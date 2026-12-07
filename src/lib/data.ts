/**
 * The lesson files as the pages see it: units, offerings, lessons and schemas,
 * read through one `Store` (a folder, or a GitHub repo). Lists are read once
 * per source; for GitHub, individual files come from the Repo's blob cache,
 * so revisiting a page is free.
 */

import type { Schema } from '@cfworker/json-schema';
import { assessmentNames, assessmentPath, type AssessmentSpec } from './domain/assessments.ts';
import {
	classRecordPaths,
	deliveryPath,
	keepPlan,
	keptStamp,
	lessonRef,
	newDelivery,
	offeringLessons,
	plansAtRisk,
	plansToKeep,
	recordPaths,
	resolveFeedback,
	today,
	unitRecordPaths,
	withDelivery,
	withMaterials,
	type DeliveryRecord,
	type Resolution,
	type TakenLesson,
	type TaughtInput,
	type ToKeep
} from './domain/deliveries.ts';
import {
	calendarPath,
	calendarPaths,
	contentPath,
	offeringPaths,
	oneOffDirs,
	outcomePath,
	schemaPaths,
	unitDirs
} from './domain/layout.ts';
import type { MaterialDraft } from './domain/materials.ts';
import { LOGO_PATHS, logoUrl } from './domain/notificationPdf.ts';
import { basename, dirname, join, normalise, stem } from './domain/paths.ts';
import { withColour } from './domain/offeringEdit.ts';
import { withLesson } from './domain/newLesson.ts';
import { isFresh, STARTER_SCHEMAS } from './domain/starter.ts';
import { offeringPath } from './domain/newOffering.ts';
import { byNumber } from './house.ts';
import { ConflictError, NotFoundError, type Loaded } from './domain/repo.ts';
import type { Store, Write } from './domain/store.ts';
import type { Lesson, Offering, RegistryEntry, SchoolCalendar, Unit } from './domain/types.ts';
import type { OutcomeSet } from './domain/unitEdit.ts';
import {
	evaluationPath,
	evaluationUnitRef,
	fromEvaluationDraft,
	type EvaluationDraft,
	type UnitEvaluation
} from './domain/unitEvaluation.ts';
import { describeProblems } from './domain/fieldNames.ts';
import { Schemas, type Problem } from './domain/validate.ts';

export interface UnitEntry {
	dir: string;
	unit: Unit;
}

/** One class's delivery record for a lesson, as read. */
export interface HeldRecord {
	path: string;
	sha: string;
	record: DeliveryRecord;
	/** The offering file the record sits beside; null for an unattributed one. */
	offeringPath: string | null;
	offering: Offering | null;
}

export class Data {
	private unitsPromise: Promise<UnitEntry[]> | null = null;
	private offeringsPromise: Promise<[string, Offering][]> | null = null;
	private schemasPromise: Promise<Schemas> | null = null;
	private calendarsPromise: Promise<Map<string, Loaded<SchoolCalendar>>> | null = null;
	private logoPromise: Promise<string | null> | null = null;

	constructor(readonly store: Store) {}

	units(): Promise<UnitEntry[]> {
		this.unitsPromise ??= this.store.paths().then((paths) =>
			Promise.all(
				unitDirs(paths.keys()).map(async (dir) => ({
					dir,
					unit: (await this.store.readJson<Unit>(join(dir, 'unit.json'))).doc
				}))
			)
		);
		return this.unitsPromise;
	}

	async unit(dir: string): Promise<Unit> {
		return (await this.store.readJson<Unit>(join(dir, 'unit.json'))).doc;
	}

	/**
	 * Every dot point a unit's lessons can link, by id, as the renderers'
	 * `load_unit` reads them: a revision unit's come from the units it
	 * `revises`; any other unit's are its own, followed by those of the units
	 * in `links_into` (Science's Working scientifically strand). Paths in both
	 * are relative to the subject, the directory holding `outcome.json`.
	 */
	async registry(dir: string, unit?: Unit): Promise<Map<string, RegistryEntry>> {
		unit ??= await this.unit(dir);
		const revises = unit.revises ?? [];
		const entries: RegistryEntry[] = revises.length ? [] : [...(unit.syllabus_registry ?? [])];
		const others = [...revises, ...(unit.links_into ?? [])];
		if (others.length) {
			const subject = await this.subjectDir(dir);
			const units = await Promise.all(
				others.map((ref) => this.unit(join(subject, ref)).catch(() => null))
			);
			for (const other of units) entries.push(...(other?.syllabus_registry ?? []));
		}
		return new Map(entries.map((r) => [r.id, r]));
	}

	/** The directory a unit's `revises` and `links_into` paths are relative to: the one holding `outcome.json`. */
	private async subjectDir(dir: string): Promise<string> {
		const outcome = outcomePath(dir, await this.store.paths());
		return outcome ? dirname(outcome) : dir;
	}

	/** The units a unit names in `links_into`, in order; a missing one is skipped. */
	async linkedUnits(dir: string, unit?: Unit): Promise<UnitEntry[]> {
		unit ??= await this.unit(dir);
		if (!unit.links_into?.length) return [];
		const subject = await this.subjectDir(dir);
		const found = await Promise.all(
			unit.links_into.map(async (ref) => {
				const at = join(subject, ref);
				const other = await this.unit(at).catch(() => null);
				return other ? [{ dir: at, unit: other }] : [];
			})
		);
		return found.flat();
	}

	/** The units whose `links_into` names this one: a strand's, such as Working scientifically. */
	async linkingUnits(dir: string): Promise<UnitEntry[]> {
		const target = normalise(dir);
		const out: UnitEntry[] = [];
		for (const entry of await this.units()) {
			if (!entry.unit.links_into?.length) continue;
			const subject = await this.subjectDir(entry.dir);
			if (entry.unit.links_into.some((ref) => join(subject, ref) === target)) out.push(entry);
		}
		return out;
	}

	offerings(): Promise<[string, Offering][]> {
		this.offeringsPromise ??= this.store.paths().then((paths) =>
			Promise.all(
				offeringPaths(paths.keys())
					.sort(byNumber)
					.map(
						async (path) =>
							[path, (await this.store.readJson<Offering>(path)).doc] as [string, Offering]
					)
			)
		);
		return this.offeringsPromise;
	}

	async offering(path: string): Promise<Offering> {
		return (await this.store.readJson<Offering>(path)).doc;
	}

	/**
	 * Saves a new class as `offerings/<id>.json` and returns its path. With
	 * `keep`, the plans earlier classes would otherwise lose go in the same
	 * commit (see `plansToKeep`); a record with several deliveries is left.
	 * Throws ConflictError if the class's file exists or a record changed, and
	 * an Error listing the problems if a schema refuses either.
	 */
	async createOffering(doc: Offering, keep: ToKeep[] = []): Promise<string> {
		const path = offeringPath(doc.id);
		await this.check('offering.schema.json', doc);
		const keeping = keep.filter((k) => k.outcome !== 'several');
		if (!keeping.length) {
			await this.store.createJson(path, doc, `Add class ${doc.id}`);
		} else {
			const kept = await this.keptWrites(
				keeping,
				`when ${doc.id} was created`,
				async (k) => (await this.lesson(join(k.offering.subject, k.ref))).doc
			);
			await this.store.writeMany(
				[{ path, doc, sha: null }, ...kept],
				`Add class ${doc.id}, keeping ${plans(keeping.length)} from earlier classes`
			);
		}
		this.offeringsPromise = null;
		return path;
	}

	/**
	 * Saves a lesson. With `keep`, the earlier classes' plans go in the same
	 * commit, kept as `before`, the lesson as it was loaded, which is what those
	 * classes had. Returns the lesson's new version id. Throws ConflictError if
	 * the lesson or a record changed since it was read.
	 */
	async saveLesson(
		path: string,
		next: Lesson,
		sha: string,
		message: string,
		keep: ToKeep[] = [],
		before: Lesson | null = null
	): Promise<string> {
		const keeping = before ? keep.filter((k) => k.outcome !== 'several') : [];
		if (!keeping.length) return this.store.writeJson(path, next, sha, message);
		const kept = await this.keptWrites(
			keeping,
			'before the lesson was edited',
			async () => before as Lesson
		);
		await this.store.writeMany(
			[{ path, doc: next, sha }, ...kept],
			`${message}, keeping ${plans(keeping.length)} from earlier classes`
		);
		return (await this.store.readText(path)).sha;
	}

	/** The earlier classes' records with each plan kept, ready to write together. */
	private async keptWrites(
		keeping: ToKeep[],
		why: string,
		planOf: (k: ToKeep) => Promise<Lesson>
	): Promise<Write[]> {
		const commit = await this.store.head();
		const stamp = keptStamp(today(), why, commit);
		const writes: Write[] = [];
		for (const k of keeping) {
			const held = (await this.store.has(k.recordPath))
				? await this.store.readJson<DeliveryRecord>(k.recordPath)
				: null;
			const record = keepPlan(
				held?.doc ?? null,
				k.offering.id,
				k.ref,
				await planOf(k),
				commit,
				stamp
			);
			await this.check('delivery.schema.json', record);
			writes.push({ path: k.recordPath, doc: record, sha: held?.sha ?? null });
		}
		return writes;
	}

	/**
	 * The plans saving this lesson would put at risk: earlier classes that took
	 * it with no plan kept, while a later year's class takes it too.
	 */
	async plansAtRisk(lessonPath: string): Promise<ToKeep[]> {
		const at = lessonRef(lessonPath);
		if (!at) return [];
		const [paths, offerings] = await Promise.all([this.store.paths(), this.offerings()]);
		const subject = normalise(at.subject);
		const classes = await Promise.all(
			offerings
				.filter(([, o]) => normalise(o.subject ?? '') === subject)
				.map(async ([path, offering]) => ({
					path,
					offering,
					lessons: await this.lessonsOf(offering)
				}))
		);
		const records = new Map<string, DeliveryRecord>();
		await Promise.all(
			classes
				.map((c) => deliveryPath(c.path, at.ref))
				.filter((p) => paths.has(p))
				.map(async (p) => records.set(p, (await this.store.readJson<DeliveryRecord>(p)).doc))
		);
		return plansAtRisk(at.ref, classes, records);
	}

	/**
	 * The plans a new class would put at risk: lessons it takes that an
	 * earlier year's class of the same subject took, with no plan kept. Reads
	 * only those lessons' records.
	 */
	async plansToKeep(next: Offering): Promise<ToKeep[]> {
		const [paths, offerings] = await Promise.all([this.store.paths(), this.offerings()]);
		const subject = normalise(next.subject ?? '');
		const earlier = offerings.filter(
			([, o]) => o.year < next.year && normalise(o.subject ?? '') === subject
		);
		const nextLessons = await this.lessonsOf(next);
		const taken = new Set(nextLessons.map((l) => l.ref));
		const classes = await Promise.all(
			earlier.map(async ([path, offering]) => ({
				path,
				offering,
				lessons: await this.lessonsOf(offering)
			}))
		);
		const records = new Map<string, DeliveryRecord>();
		const wanted = classes.flatMap((c) =>
			c.lessons.filter((l) => taken.has(l.ref)).map((l) => deliveryPath(c.path, l.ref))
		);
		await Promise.all(
			wanted
				.filter((p) => paths.has(p))
				.map(async (p) => records.set(p, (await this.store.readJson<DeliveryRecord>(p)).doc))
		);
		return plansToKeep({ offering: next, lessons: nextLessons }, classes, records);
	}

	/** Every lesson a class takes, as `deliveries.py` lists them. */
	private async lessonsOf(offering: Offering): Promise<TakenLesson[]> {
		const subject = normalise(offering.subject ?? '');
		const paths = [...(await this.store.paths()).keys()];
		const units = new Map<string, string[] | null>();
		for (const entry of offering.units ?? []) {
			if (entry.lessons || units.has(entry.unit)) continue;
			const unit = await this.unit(join(subject, entry.unit)).catch(() => null);
			units.set(entry.unit, unit?.lessons ?? null);
		}
		const listJson = (dir: string) => {
			const prefix = `${join(subject, dir)}/`;
			return paths
				.filter((p) => p.startsWith(prefix) && p.endsWith('.json'))
				.map((p) => p.slice(subject.length + 1));
		};
		return offeringLessons(offering, (u) => units.get(u) ?? null, listJson);
	}

	/**
	 * Saves a new unit as `dir/unit.json`. On a fresh start (no units, classes
	 * or schemas yet) the starter schemas are written first, so this and every
	 * later save is checked. Throws ConflictError if the unit's file exists,
	 * and an Error listing the problems if the schema refuses it.
	 */
	async createUnit(dir: string, doc: Unit): Promise<void> {
		if (isFresh((await this.store.paths()).keys())) {
			for (const [name, schema] of Object.entries(STARTER_SCHEMAS)) {
				await this.store.createJson(join('schemas', name), schema, `Add starter ${name}`);
			}
			this.schemasPromise = null;
		}
		await this.check('unit.schema.json', doc);
		await this.store.createJson(join(dir, 'unit.json'), doc, `Add unit ${basename(dir)}`);
		this.unitsPromise = null;
	}

	/** The unit's file as it stands, with its version for a later save. */
	unitFile(dir: string): Promise<Loaded<Unit>> {
		return this.store.readJson<Unit>(join(dir, 'unit.json'));
	}

	/**
	 * Every dot point id a plan in the unit's directory links, so the editor
	 * never removes one in use. Reads every plan under the unit, listed or not.
	 */
	async linkedIds(dir: string): Promise<Set<string>> {
		const prefix = dir + '/';
		const plans = [...(await this.store.paths()).keys()].filter(
			(p) => p.startsWith(prefix) && p.endsWith('.json') && p !== join(dir, 'unit.json')
		);
		const ids = new Set<string>();
		for (const lesson of await Promise.all(plans.map((p) => this.lesson(p).catch(() => null)))) {
			for (const link of lesson?.doc.curriculum_links ?? []) ids.add(link.id);
		}
		return ids;
	}

	/**
	 * Saves a unit's own fields. Throws ConflictError if the file changed
	 * since it was read, and an Error listing the problems if the schema
	 * refuses it.
	 */
	async saveUnit(dir: string, next: Unit, sha: string, message: string): Promise<string> {
		await this.check('unit.schema.json', next);
		const newSha = await this.store.writeJson(join(dir, 'unit.json'), next, sha, message);
		this.unitsPromise = null;
		return newSha;
	}

	/**
	 * The outcomes that apply to a unit: the nearest `outcome.json` at or
	 * above it, as the renderers find it, or null where the subject has none.
	 */
	async outcomesFor(dir: string): Promise<(Loaded<OutcomeSet> & { path: string }) | null> {
		const path = outcomePath(dir, await this.store.paths());
		if (!path) return null;
		return { path, ...(await this.store.readJson<OutcomeSet>(path)) };
	}

	/** Every outcome code a unit names, among the units that take their outcomes from `path`. */
	async usedCodes(path: string): Promise<Set<string>> {
		const paths = await this.store.paths();
		const codes = new Set<string>();
		for (const { dir, unit } of await this.units()) {
			if (outcomePath(dir, paths) !== path) continue;
			for (const code of unit.applicable_outcomes ?? []) codes.add(code);
		}
		return codes;
	}

	/**
	 * Saves a subject's outcomes: over the file read with `sha`, or as a new
	 * file when `sha` is null. Throws ConflictError if the file changed (or
	 * appeared) meanwhile, and an Error listing the problems if the schema
	 * refuses it.
	 */
	async saveOutcomes(
		path: string,
		next: OutcomeSet,
		sha: string | null,
		message: string
	): Promise<string> {
		await this.check('outcome.schema.json', next);
		return sha === null
			? this.store.createJson(path, next, message)
			: this.store.writeJson(path, next, sha, message);
	}

	/**
	 * Saves a new plan at `unitDir/ref` and adds it to the unit's index, in
	 * that order, as two writes. Both files are checked against the schemas
	 * before either is written. Throws ConflictError if the plan's file
	 * exists. A unit that changed meanwhile is read again and the plan added
	 * to that; if the index still cannot be written, the Error says the plan
	 * is saved but not listed.
	 */
	async createLesson(unitDir: string, ref: string, doc: Lesson, message?: string): Promise<void> {
		const path = join(unitDir, ref);
		const unitPath = join(unitDir, 'unit.json');
		const name = stem(ref);
		const { doc: unit, sha } = await this.store.readJson<Unit>(unitPath);
		await this.check('lesson.schema.json', doc);
		await this.check('unit.schema.json', withLesson(unit, ref));
		await this.store.createJson(path, doc, message || `Add lesson ${name}`);
		const listed = `List ${name} in ${basename(unitDir)}`;
		try {
			try {
				await this.store.writeJson(unitPath, withLesson(unit, ref), sha, listed);
			} catch (error) {
				if (!(error instanceof ConflictError)) throw error;
				this.store.refresh();
				const fresh = await this.store.readJson<Unit>(unitPath);
				await this.store.writeJson(unitPath, withLesson(fresh.doc, ref), fresh.sha, listed);
			}
		} catch (error) {
			throw new Error(
				`${name} is saved, but adding it to ${unitPath} failed: ${(error as Error).message} Add "${ref}" to the unit's lessons by hand.`,
				{ cause: error }
			);
		} finally {
			this.unitsPromise = null;
		}
	}

	/**
	 * Fixes a class's colour (or clears it, with null) and saves the offering.
	 * Throws ConflictError if the file changed since it was read, and an Error listing the problems if the schema refuses it.
	 */
	async setColour(path: string, colour: string | null): Promise<void> {
		const { doc, sha } = await this.store.readJson<Offering>(path);
		const next = withColour(doc, colour);
		const schemas = await this.schemas();
		// A folder without schemas/ saves unchecked.
		if (schemas.has('offering.schema.json')) {
			const problems = schemas.validate('offering.schema.json', next);
			if (problems.length) throw problemError('offering.schema.json', problems);
		}
		const message = colour ? `Set ${doc.id} colour to ${colour}` : `Clear ${doc.id} colour`;
		await this.store.writeJson(path, next, sha, message);
		const list = await this.offerings();
		this.offeringsPromise = Promise.resolve(
			list.map(([p, o]) => [p, p === path ? next : o] as [string, Offering])
		);
	}

	/**
	 * Saves an edited class over the version `sha` names and returns the new
	 * version id. Throws ConflictError if the file changed since it was read,
	 * and an Error listing the problems if the schema refuses it.
	 */
	async saveOffering(path: string, doc: Offering, sha: string, message: string): Promise<string> {
		await this.check('offering.schema.json', doc);
		const next = await this.store.writeJson(path, doc, sha, message);
		const list = await this.offerings();
		this.offeringsPromise = Promise.resolve(
			list.map(([p, o]) => [p, p === path ? doc : o] as [string, Offering])
		);
		return next;
	}

	/** A class's assessment specs, as file stems, from the listing alone. */
	async assessments(offeringPath: string): Promise<string[]> {
		return assessmentNames(offeringPath, (await this.store.paths()).keys());
	}

	/** One of a class's assessment specs, by file stem. */
	assessment(offeringPath: string, name: string): Promise<Loaded<AssessmentSpec>> {
		return this.store.readJson<AssessmentSpec>(assessmentPath(offeringPath, name));
	}

	/**
	 * Saves a spec and its notification together: one commit on GitHub, two
	 * writes in a folder (PartlySavedError if only the first lands). `specSha`
	 * and `notificationSha` are the versions loaded, or null for new files.
	 * Throws ConflictError if either changed (or exists) meanwhile, and an
	 * Error listing the problems if the spec's schema refuses it. A repo
	 * without `schemas/assessment.schema.json` saves unchecked.
	 */
	async saveAssessment(
		specPath: string,
		spec: AssessmentSpec,
		specSha: string | null,
		notification: string,
		notificationSha: string | null,
		message: string
	): Promise<void> {
		await this.check('assessment.schema.json', spec);
		await this.store.writeMany(
			[
				{ path: specPath, doc: spec, sha: specSha },
				{ path: spec.notification, text: notification, sha: notificationSha }
			],
			message
		);
	}

	/** A text file by its repo path, or null where there is none. */
	async text(path: string): Promise<string | null> {
		return (await this.textFile(path))?.doc ?? null;
	}

	/**
	 * A text file by its repo path, with its version, or null where there is
	 * none. Read by path, not from the listing, so a folder finds a file
	 * outside the folders it lists (a spec's notification can sit anywhere).
	 */
	async textFile(path: string): Promise<Loaded<string> | null> {
		try {
			return await this.store.readText(path);
		} catch (error) {
			if (error instanceof NotFoundError) return null;
			throw error;
		}
	}

	/** The logo (`assets/logo.*`) as a `data:` URL, or null where the files hold none. */
	logo(): Promise<string | null> {
		this.logoPromise ??= (async () => {
			for (const path of LOGO_PATHS) {
				try {
					return logoUrl(path, await this.store.readBase64(path));
				} catch (error) {
					if (!(error instanceof NotFoundError)) throw error;
				}
			}
			return null;
		})();
		return this.logoPromise;
	}

	/** The school calendars, `calendar/<year>.json`, by path, each with its version. */
	calendars(): Promise<Map<string, Loaded<SchoolCalendar>>> {
		this.calendarsPromise ??= this.store
			.paths()
			.then(
				async (paths) =>
					new Map(
						await Promise.all(
							calendarPaths(paths.keys()).map(
								async (path) => [path, await this.store.readJson<SchoolCalendar>(path)] as const
							)
						)
					)
			);
		return this.calendarsPromise;
	}

	/**
	 * Saves a year's school calendar: over the version `sha` names, or as a
	 * new file when `sha` is null. Returns the new version id. Throws
	 * ConflictError if the file changed since it was read (or appeared
	 * meanwhile), and an Error listing the problems if the schema refuses it.
	 */
	async saveCalendar(doc: SchoolCalendar, sha: string | null, message: string): Promise<string> {
		await this.check('calendar.schema.json', doc);
		const path = calendarPath(doc.year);
		const next = sha
			? await this.store.writeJson(path, doc, sha, message)
			: await this.store.createJson(path, doc, message);
		this.calendarsPromise = null;
		return next;
	}

	/**
	 * Every delivery record one class holds, read on demand for the one page
	 * that shows the whole class's year (the calendar).
	 */
	async classDeliveries(offeringPath: string): Promise<{ path: string; record: DeliveryRecord }[]> {
		const paths = classRecordPaths((await this.store.paths()).keys(), offeringPath);
		return Promise.all(
			paths.map(async (path) => ({
				path,
				record: (await this.store.readJson<DeliveryRecord>(path)).doc
			}))
		);
	}

	/**
	 * One class's records for one unit's lessons, each with its lesson's ref
	 * relative to the unit, for the unit's coverage page. Empty when the class
	 * teaches another subject.
	 */
	async unitDeliveries(
		offeringPath: string,
		unitDir: string
	): Promise<{ ref: string; record: DeliveryRecord }[]> {
		const [paths, teaches] = await Promise.all([
			this.store.paths(),
			this.teaches(offeringPath, unitDir)
		]);
		if (!teaches) return [];
		return Promise.all(
			unitRecordPaths(paths.keys(), offeringPath, unitDir).map(async ({ path, ref }) => ({
				ref,
				record: (await this.store.readJson<DeliveryRecord>(path)).doc
			}))
		);
	}

	/**
	 * One class's unit evaluation, read on demand: the one file, or null where
	 * the class has none yet or teaches another subject.
	 */
	async unitEvaluation(
		offeringPath: string,
		unitDir: string
	): Promise<Loaded<UnitEvaluation> | null> {
		const path = evaluationPath(offeringPath, unitDir);
		if (!path || !(await this.teaches(offeringPath, unitDir))) return null;
		if (!(await this.store.has(path))) return null;
		return this.store.readJson<UnitEvaluation>(path);
	}

	/**
	 * Saves one class's unit evaluation in one write: over `held`, the file as
	 * read, or as the class's first when `held` is null. Gives back what was
	 * written, to save over next. Throws ConflictError if the file changed
	 * since it was read (or appeared meanwhile), and an Error listing the
	 * problems if the schema refuses it.
	 */
	async saveUnitEvaluation(
		offeringPath: string,
		offering: Offering,
		unitDir: string,
		held: Loaded<UnitEvaluation> | null,
		draft: EvaluationDraft
	): Promise<Loaded<UnitEvaluation>> {
		const path = evaluationPath(offeringPath, unitDir);
		const unit = evaluationUnitRef(unitDir);
		if (!path || !unit) throw new Error(`${unitDir} is not under a units/ or revision/ directory.`);
		const doc = fromEvaluationDraft(held?.doc ?? null, draft, offering.id, unit);
		await this.check('evaluation.schema.json', doc);
		const message = `Unit evaluation: ${basename(unitDir)} for ${offering.id}`;
		const sha = held
			? await this.store.writeJson(path, doc, held.sha, message)
			: await this.store.createJson(path, doc, message);
		return { doc, sha };
	}

	/** Whether the class teaches the unit's subject, as its offering names it. */
	private async teaches(offeringPath: string, unitDir: string): Promise<boolean> {
		const subject = lessonRef(`${unitDir}/`)?.subject;
		const offering = await this.offering(offeringPath);
		return subject !== undefined && normalise(offering.subject ?? '') === normalise(subject);
	}

	/** The subject's one-off lessons, as `one_offs/<name>` relative to the subject. */
	async oneOffs(subject: string): Promise<string[]> {
		return oneOffDirs((await this.store.paths()).keys(), subject);
	}

	lesson(path: string): Promise<Loaded<Lesson>> {
		return this.store.readJson<Lesson>(path);
	}

	/** The plan's paired content file, or null where none is written yet. */
	async content(lessonPath: string): Promise<string | null> {
		const path = contentPath(lessonPath);
		if (!(await this.store.has(path))) return null;
		return (await this.store.readText(path)).doc;
	}

	/**
	 * Every class's record for one lesson, in class-directory order. Reads
	 * only the files at the lesson's own path under each `taught/`, as
	 * `lesson_deliveries` in the data repo's `scripts/deliveries.py` does: a
	 * class whose offering teaches another subject is skipped, and an
	 * unattributed directory matches on path alone.
	 */
	async deliveries(lessonPath: string): Promise<HeldRecord[]> {
		const at = lessonRef(lessonPath);
		if (!at) return [];
		const [paths, offerings] = await Promise.all([this.store.paths(), this.offerings()]);
		type Found = Omit<HeldRecord, 'sha' | 'record'>;
		const found = recordPaths(paths.keys(), at.ref).flatMap(
			({ path, offeringPath, unattributed }): Found[] => {
				const offering = offerings.find(([p]) => p === offeringPath)?.[1] ?? null;
				if (offering) {
					return normalise(offering.subject ?? '') === normalise(at.subject)
						? [{ path, offeringPath, offering }]
						: [];
				}
				return unattributed ? [{ path, offeringPath: null, offering: null }] : [];
			}
		);
		return Promise.all(
			found.map(async (f) => {
				const { doc, sha } = await this.store.readJson<DeliveryRecord>(f.path);
				return { ...f, sha, record: doc };
			})
		);
	}

	/**
	 * Records one class's delivery of a lesson, in one write: appended to the
	 * class's record, or a new record for its first. `plan` is the lesson as
	 * it stands. Throws ConflictError if the record changed since it was read
	 * (or appeared meanwhile), and an Error listing the problems if the
	 * schema refuses it.
	 */
	async markTaught(
		offeringPath: string,
		offering: Offering,
		lessonPath: string,
		plan: Lesson,
		input: TaughtInput
	): Promise<void> {
		const at = lessonRef(lessonPath);
		if (!at) throw new Error(`${lessonPath} is not under a units/ or revision/ directory.`);
		const path = deliveryPath(offeringPath, at.ref);
		const delivery = newDelivery(input, plan, await this.store.head());
		const message = `Taught ${stem(lessonPath)} to ${offering.id}`;
		if (await this.store.has(path)) {
			const { doc, sha } = await this.store.readJson<DeliveryRecord>(path);
			const next = withDelivery(doc, offering.id, at.ref, delivery);
			await this.check('delivery.schema.json', next);
			await this.store.writeJson(path, next, sha, message);
		} else {
			const next = withDelivery(null, offering.id, at.ref, delivery);
			await this.check('delivery.schema.json', next);
			await this.store.createJson(path, next, message);
		}
	}

	/**
	 * Applies or declines feedback in one record. Throws ConflictError if the
	 * record changed since `held` was read.
	 */
	async resolve(held: HeldRecord, resolutions: Resolution[], message: string): Promise<void> {
		const next = resolveFeedback(held.record, resolutions);
		await this.check('delivery.schema.json', next);
		await this.store.writeJson(held.path, next, held.sha, message);
	}

	/**
	 * Sets the links on one delivery in a record. Throws ConflictError if the
	 * record changed since `held` was read.
	 */
	async saveMaterials(
		held: HeldRecord,
		delivery: number,
		drafts: MaterialDraft[],
		message: string
	): Promise<void> {
		const next = withMaterials(held.record, delivery, drafts);
		await this.check('delivery.schema.json', next);
		await this.store.writeJson(held.path, next, held.sha, message);
	}

	/** Throws the schema's problems, if the files include it; a folder without schemas/ saves unchecked. */
	private async check(name: string, doc: unknown): Promise<void> {
		const schemas = await this.schemas();
		if (!schemas.has(name)) return;
		const problems = schemas.validate(name, doc);
		if (problems.length) throw problemError(name, problems);
	}

	schemas(): Promise<Schemas> {
		this.schemasPromise ??= this.store.paths().then(async (paths) => {
			const entries = await Promise.all(
				schemaPaths(paths.keys()).map(
					async (path) => [basename(path), (await this.store.readJson<Schema>(path)).doc] as const
				)
			);
			return new Schemas(Object.fromEntries(entries));
		});
		return this.schemasPromise;
	}
}

/** An Error that lists a schema's problems in plain words, one sentence each. */
function problemError(schema: string, problems: Problem[]): Error {
	return new Error(describeProblems(schema, problems).join(' '));
}

/** "1 plan", "3 plans". */
function plans(n: number): string {
	return `${n} plan${n === 1 ? '' : 's'}`;
}
