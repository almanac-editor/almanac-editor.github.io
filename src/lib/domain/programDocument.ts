/**
 * The Program: the printed document for one class's unit, as taught. The
 * program page (`/program?u=&o=&t=`) prints it as a PDF, as the notification
 * page prints a notification. This lays it out as plain data:
 *
 *   the title         subject, unit, class
 *   the overview      as the planner's Word document set it out: Summary
 *                     and Duration; Outcomes, Unit overview and Assessment
 *                     overview; Overarching questions and Adjustments and
 *                     extensions
 *   the lesson table  one row per lesson in the class's order, and any
 *                     lesson taught in place of one after them: Syllabus,
 *                     Learning activities (intentions, success criteria,
 *                     each step's label and minutes, resources), Evidence
 *                     of learning, Register and feedback. Each lesson is
 *                     laid out from the plan as taught (the latest
 *                     delivery's `plan`), else the plan as it stands
 *   traceability      each dot point: the lessons it is taught in, with
 *                     their coverage, the tasks that assess it, and whether
 *                     it has been taught yet
 *   references        the unit's and its lessons', each once, in
 *                     alphabetical order and numbered; a lesson cites
 *                     the numbers of its own rather than repeating them
 *   unit evaluation   What worked, What could change, Student voice, then
 *                     Evaluation by
 *
 * and lists the gaps worth filling before it prints: lessons not marked
 * taught, no unit evaluation, an evaluation heading left empty. A lesson not
 * taught still prints, its Register empty.
 */

import {
	agreedLessons,
	coverage,
	gather,
	lessonSources,
	reachWords,
	taughtSources,
	type Reach
} from './coverage.ts';
import type { Delivery, DeliveryRecord, FeedbackStatus } from './deliveries.ts';
import { DIFFERENTIATION_LABELS } from './lessonView.ts';
import { termOf } from './schedule.ts';
import type { Task } from './tasks.ts';
import type { Lesson, Offering, RegistryEntry, SchoolCalendar, Unit } from './types.ts';
import { HEADINGS, type Heading, type UnitEvaluation } from './unitEvaluation.ts';

export interface ProgramInput {
	unit: Unit;
	offering: Offering;
	/** The class's name, as the app shows it. */
	className: string;
	/** The subject's name, as the app shows it. */
	subject: string;
	/** The term the class takes the unit in, where it names one. */
	term: string | null;
	/**
	 * Only deliveries in this term count, where the class takes the unit in
	 * more than one: the coverage page's rule. Null counts every delivery.
	 */
	termFilter: string | null;
	/** The class's lessons for the unit, relative to it, in its order. */
	refs: string[];
	/** Every plan read, as it stands, by ref; null where it is gone. */
	plans: Map<string, Lesson | null>;
	/** The class's delivery records for the unit's lessons. */
	held: { ref: string; record: DeliveryRecord }[];
	calendars: SchoolCalendar[];
	/** The unit's registry, then those of the units it links into. */
	registry: RegistryEntry[];
	/** The tasks the class sat. */
	tasks: Task[];
	/** The subject's outcomes, to word the unit's codes; empty where it has none. */
	outcomes: { code: string; text: string }[];
	evaluation: UnitEvaluation | null;
}

export interface DotPoint {
	id: string;
	/** The registry's wording; null for an id the registry does not hold. */
	text: string | null;
}

/** One step of a lesson's run sheet: its label, or its text where it has none. */
export interface ProgramStep {
	label: string;
	minutes: number;
}

export interface RegisterEntry {
	/** `YYYY-MM-DD`, or null where the record has no date. */
	taught: string | null;
	by: string | null;
	deviations: string | null;
}

export interface RegisterFeedback {
	issue: string;
	change: string | null;
	status: FeedbackStatus;
}

export interface ProgramLesson {
	ref: string;
	/** `lessons/03_hats.json` -> `03`; null for a name with no number. */
	number: string | null;
	/** False where the plan is gone and was never kept: only the ref prints. */
	found: boolean;
	/** Laid out from a plan a delivery kept, not the plan as it stands. */
	asTaught: boolean;
	/** Taught in place of a lesson in the class's list. */
	extra: boolean;
	title: string;
	description: string;
	dotPoints: DotPoint[];
	intentions: string[];
	steps: ProgramStep[];
	minutes: number;
	resources: string[];
	criteria: string[];
	/** The numbers of the lesson's references in the Program's list, lowest first. */
	citations: number[];
	formative: string | null;
	evidence: string[];
	/** Each delivery counted, in the order taught; empty for a lesson not taught. */
	register: RegisterEntry[];
	feedback: RegisterFeedback[];
}

export interface TraceRow {
	id: string;
	text: string;
	phase: string;
	/**
	 * The lessons it is taught in, in the class's order, each with its
	 * coverage: the plan as taught for a lesson taught, else as it stands.
	 */
	lessons: { number: string | null; title: string; coverage: string }[];
	/** The class's tasks that assess it: "Redesign folio (assessment)". */
	tasks: string[];
	/** Some lesson the class was taught reaches it. */
	taught: boolean;
}

export interface ProgramEvaluation {
	/** Each heading's paragraphs, split on blank lines; empty where nothing is written. */
	headings: { key: Heading; label: string; paragraphs: string[] }[];
	by: string | null;
	date: string | null;
}

export interface Gap {
	kind: 'not-taught' | 'no-evaluation' | 'empty-heading' | 'no-plan';
	text: string;
	/** The lesson's ref, for a gap about one lesson. */
	ref?: string;
}

export interface Program {
	subject: string;
	unit: string;
	className: string;
	year: number;
	term: string | null;
	summary: string | null;
	/** The unit's indicative hours, else the class time its lessons plan. */
	duration: string;
	outcomes: DotPoint[];
	/** The unit's overview: big ideas and key concepts, as paragraphs. */
	overview: string[];
	questions: string[];
	/** The unit's differentiation, as Adjustments and extensions. */
	adjustments: { label: string; text: string }[];
	assessments: {
		title: string;
		/** "Assessment of learning", from the task's AOL, AFL or AAL. */
		type: string | null;
		weight: number | null;
		description: string | null;
	}[];
	lessons: ProgramLesson[];
	trace: TraceRow[];
	/** Every reference the unit and its lessons give, each once, numbered from 1. */
	references: { number: number; citation: string }[];
	/** The class's unit evaluation; with none written, its headings empty. */
	evaluation: ProgramEvaluation;
	gaps: Gap[];
}

export const HEADING_LABELS: Record<Heading, string> = {
	worked: 'What worked',
	could_change: 'What could change',
	student_voice: 'Student voice'
};

/** `lessons/03_hats.json` -> `03`; null for a name with no number. */
export const lessonNumber = (ref: string) => ref.split('/').pop()?.match(/^\d+/)?.[0] ?? null;

const ASSESSMENT_TYPES: Record<string, string> = {
	AOL: 'Assessment of learning',
	AFL: 'Assessment for learning',
	AAL: 'Assessment as learning'
};

const text = (value: unknown): string | null =>
	typeof value === 'string' && value.trim() ? value.trim() : null;

const strings = (value: unknown): string[] =>
	Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string' && !!v.trim()) : [];

/** Prose as paragraphs: split on blank lines, each trimmed. */
export function paragraphs(prose: string | undefined): string[] {
	return (prose ?? '')
		.replace(/\r\n?/g, '\n')
		.split(/\n\s*\n/)
		.map((p) => p.trim())
		.filter(Boolean);
}

function lessonRow(
	ref: string,
	deliveries: Delivery[],
	current: Lesson | null,
	byId: Map<string, RegistryEntry>,
	extra: boolean
): { lesson: ProgramLesson; cites: string[] } {
	const kept = deliveries.findLast((d) => d.plan)?.plan ?? null;
	const plan = kept ?? current;
	const resource = (r: { name?: unknown; notes?: unknown }) =>
		[text(r.name), text(r.notes)].filter(Boolean).join(': ');
	const steps = (plan?.sections ?? []).map((s) => ({
		label: text(s.label) ?? text(s.section) ?? '',
		minutes: typeof s.duration_minutes === 'number' ? s.duration_minutes : 0
	}));
	const ids = [...new Set((plan?.curriculum_links ?? []).map((l) => l.id))];
	const cites = (plan?.references ?? []).map((r) => text(r.citation)).filter((c) => c !== null);
	const lesson: ProgramLesson = {
		ref,
		number: lessonNumber(ref),
		found: plan !== null,
		asTaught: kept !== null,
		extra,
		title: text(plan?.title) ?? ref,
		description: text(plan?.description) ?? '',
		dotPoints: ids.map((id) => ({ id, text: byId.get(id)?.text ?? null })),
		intentions: strings(plan?.learning_intentions),
		steps,
		minutes:
			typeof plan?.duration_minutes === 'number'
				? plan.duration_minutes
				: steps.reduce((n, s) => n + s.minutes, 0),
		resources: (plan?.resources ?? []).map(resource).filter(Boolean),
		criteria: strings(plan?.success_criteria),
		citations: [],
		formative: text(plan?.assessment?.formative),
		evidence: strings(plan?.assessment?.evidence),
		register: deliveries.map((d) => ({
			taught: text(d.taught),
			by: text(d.by),
			deviations: text(d.deviations)
		})),
		feedback: deliveries.flatMap((d) =>
			(d.feedback ?? []).map((f) => ({
				issue: f.issue,
				change: text(f.change),
				status: f.status
			}))
		)
	};
	return { lesson, cites };
}

/**
 * A dot point's lessons: those in the class's list that link it, a lesson
 * taught going by the plan it was taught from, then any taught in place of a
 * listed one. In the lesson table's order, one entry per lesson.
 */
function traceLessons(planned: Reach[], taught: Reach[], lessons: ProgramLesson[]) {
	const byRef = new Map<string, Reach>();
	for (const reach of planned) if (reach.ref) byRef.set(reach.ref, reach);
	for (const lesson of lessons) {
		if (lesson.register.length) byRef.delete(lesson.ref);
	}
	for (const reach of taught) if (reach.ref) byRef.set(reach.ref, reach);
	return lessons
		.filter((lesson) => byRef.has(lesson.ref))
		.map((lesson) => {
			const reach = byRef.get(lesson.ref)!;
			return { number: lesson.number, title: lesson.title, coverage: reachWords(reach.link) };
		});
}

export function programDocument(input: ProgramInput): Program {
	const { unit, offering, refs, plans, held, calendars, registry, termFilter } = input;
	const byId = new Map(registry.map((e) => [e.id, e]));
	const inTerm = (d: Delivery) => {
		if (termFilter === null || !d.taught) return true;
		const at = termOf(d.taught, calendars);
		return !at || at.term.name === termFilter;
	};
	const records = new Map(held.map((h) => [h.ref, h.record]));
	const deliveriesOf = (ref: string) => (records.get(ref)?.deliveries ?? []).filter(inTerm);
	// A lesson taught in place of one in the list, after the list, in path order.
	const extras = held
		.map((h) => h.ref)
		.filter((ref) => !refs.includes(ref) && deliveriesOf(ref).length > 0)
		.sort();
	const rows = [
		...refs.map((ref) => lessonRow(ref, deliveriesOf(ref), plans.get(ref) ?? null, byId, false)),
		...extras.map((ref) => lessonRow(ref, deliveriesOf(ref), plans.get(ref) ?? null, byId, true))
	];
	const lessons = rows.map((row) => row.lesson);

	// One list of references: the unit's, then each lesson's, the same one once.
	// Sorted as APA sorts them, by their text without the italics' asterisks.
	const sortKey = (c: string) => c.replace(/\*/g, '').toLowerCase();
	const allCitations = [
		...new Set(
			[...strings(unit.references), ...rows.flatMap((row) => row.cites)].map((c) => c.trim())
		)
	].sort((a, b) => sortKey(a).localeCompare(sortKey(b)));
	const numberOf = new Map(allCitations.map((c, i) => [c, i + 1]));
	for (const { lesson, cites } of rows) {
		lesson.citations = [...new Set(cites.map((c) => numberOf.get(c.trim())!))].sort(
			(a, b) => a - b
		);
	}

	const taught = gather(
		registry,
		taughtSources(
			held.map((h) => ({ ...h, current: plans.get(h.ref) ?? null })),
			termFilter,
			calendars
		),
		input.tasks
	);
	const planned = gather(
		registry,
		lessonSources(refs.map((ref) => ({ ref, lesson: plans.get(ref) ?? null }))),
		input.tasks
	);
	const report = coverage(registry, planned, taught, agreedLessons(unit, registry));
	const own = new Set((unit.syllabus_registry ?? []).map((e) => e.id));
	const trace = report.rows
		.filter((row) => own.has(row.entry.id))
		.map((row) => ({
			id: row.entry.id,
			text: row.entry.text,
			phase: row.entry.phase,
			lessons: traceLessons(row.planned, row.taught ?? [], lessons),
			tasks: [...new Set(row.tasks.map((r) => r.title))],
			taught: (row.taught ?? []).length > 0
		}));

	const words = new Map(input.outcomes.map((o) => [o.code, o.text]));
	const evaluation = input.evaluation;
	const gaps: Gap[] = [];
	for (const lesson of lessons) {
		if (!lesson.found) {
			gaps.push({
				kind: 'no-plan',
				ref: lesson.ref,
				text: `${lesson.ref} has no plan.`
			});
		}
		if (lesson.register.length === 0) {
			gaps.push({
				kind: 'not-taught',
				ref: lesson.ref,
				text: `${lesson.title} is not marked taught.`
			});
		}
	}
	if (!evaluation) {
		gaps.push({ kind: 'no-evaluation', text: 'No unit evaluation yet.' });
	} else {
		for (const key of HEADINGS) {
			if (!text(evaluation[key])) {
				gaps.push({
					kind: 'empty-heading',
					text: `Nothing written under ${HEADING_LABELS[key]}.`
				});
			}
		}
	}

	const hours = unit.indicative_hours;
	const minutes = lessons.reduce((n, l) => n + l.minutes, 0);
	const differentiation = (unit.differentiation ?? {}) as Record<string, unknown>;
	return {
		subject: input.subject,
		unit: unit.unit_title,
		className: input.className,
		year: offering.year,
		term: input.term,
		summary: text(unit.description),
		duration:
			typeof hours === 'number'
				? `${hours} hour${hours === 1 ? '' : 's'}`
				: `${Math.round(minutes / 6) / 10} hours of class time, ${lessons.length} lesson${lessons.length === 1 ? '' : 's'}`,
		outcomes: (unit.applicable_outcomes ?? []).map((code) => ({
			id: code,
			text: words.get(code) ?? null
		})),
		// A heading of its own, such as "Unit overview", is the table's to give.
		overview: paragraphs(text(unit.overview)?.replace(/^#+ .*\n*/, '') ?? ''),
		questions: strings(unit.overarching_questions),
		adjustments: Object.entries(differentiation).flatMap(([key, value]) => {
			const said = text(value);
			return said
				? [{ label: (DIFFERENTIATION_LABELS as Record<string, string>)[key] ?? key, text: said }]
				: [];
		}),
		assessments: input.tasks.map((t) => ({
			title: t.title,
			type: ASSESSMENT_TYPES[text(t.assessment_type) ?? ''] ?? text(t.assessment_type),
			weight: typeof t.weight === 'number' ? t.weight : null,
			description: text(t.description) ?? text(t.overview)
		})),
		lessons,
		trace,
		references: allCitations.map((citation, i) => ({ number: i + 1, citation })),
		evaluation: {
			headings: HEADINGS.map((key) => ({
				key,
				label: HEADING_LABELS[key],
				paragraphs: paragraphs(text(evaluation?.[key]) ?? '')
			})),
			by: text(evaluation?.by),
			date: text(evaluation?.date)
		},
		gaps
	};
}
