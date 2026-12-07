import { describe, expect, it } from 'vitest';
import { Data } from './data.ts';
import { dump } from './domain/format.ts';
import { blankLesson } from './domain/newLesson.ts';
import { blankUnit } from './domain/newUnit.ts';
import { STARTER_SCHEMAS } from './domain/starter.ts';
import { ConflictError, NotFoundError, type Loaded } from './domain/repo.ts';
import { contentOf, type Store, type Write } from './domain/store.ts';
import type { Lesson, Offering, Unit } from './domain/types.ts';

const UNIT = 'subjects/sorting/units/sorting_things';

/** The required fields of a plan, as a data repo's schema has them. */
const lessonSchema = {
	$schema: 'https://json-schema.org/draft/2020-12/schema',
	type: 'object',
	required: ['title', 'description', 'duration_minutes', 'sections'],
	properties: {
		sections: {
			type: 'array',
			minItems: 1,
			items: { type: 'object', properties: { section: { type: 'string', minLength: 1 } } }
		}
	}
};

/** Files in memory, versioned by their text. `beforeWrite` can change a file between read and write. */
class MemoryStore implements Store {
	writes: string[] = [];
	beforeWrite: ((path: string) => void) | null = null;
	constructor(readonly files: Map<string, string>) {}
	async paths() {
		return new Map([...this.files.keys()].map((p) => [p, this.files.get(p) ?? '']));
	}
	refresh() {}
	async has(path: string) {
		return this.files.has(path);
	}
	async readBase64(path: string): Promise<string> {
		const text = this.files.get(path);
		if (text === undefined) throw new NotFoundError(path);
		return btoa(text);
	}
	async readText(path: string): Promise<Loaded<string>> {
		const text = this.files.get(path);
		if (text === undefined) throw new NotFoundError(path);
		return { doc: text, sha: text };
	}
	async readJson<T>(path: string): Promise<Loaded<T>> {
		const { doc, sha } = await this.readText(path);
		return { doc: JSON.parse(doc) as T, sha };
	}
	async writeJson(path: string, doc: unknown, sha: string) {
		this.beforeWrite?.(path);
		if (this.files.get(path) !== sha) throw new ConflictError(`${path} changed`);
		this.files.set(path, dump(doc));
		this.writes.push(path);
		return dump(doc);
	}
	async createJson(path: string, doc: unknown) {
		if (this.files.has(path)) throw new ConflictError(`${path} already exists.`);
		this.files.set(path, dump(doc));
		this.writes.push(path);
		return dump(doc);
	}
	async writeMany(files: Write[]) {
		for (const f of files) {
			if (f.sha === null ? this.files.has(f.path) : this.files.get(f.path) !== f.sha) {
				throw new ConflictError(`${f.path} changed`);
			}
		}
		for (const f of files) {
			this.files.set(f.path, contentOf(f));
			this.writes.push(f.path);
		}
	}
	async head() {
		return null;
	}
}

const unit: Unit = {
	unit_title: 'Sorting things',
	syllabus_registry: [],
	lessons: ['lessons/01_socks.json']
};

const plan = (): Lesson => ({
	...blankLesson('Sorting hats', 50),
	sections: [{ section: 'Sort the hats.', duration_minutes: 50 }]
});

function setup(withSchema = true) {
	const files = new Map([[`${UNIT}/unit.json`, dump(unit)]]);
	if (withSchema) files.set('schemas/lesson.schema.json', JSON.stringify(lessonSchema));
	const store = new MemoryStore(files);
	return { store, data: new Data(store) };
}

describe('Data.createLesson', () => {
	it('writes the plan, then lists it in the unit', async () => {
		const { store, data } = setup();
		await data.createLesson(UNIT, 'lessons/02_sorting_hats.json', plan());
		expect(store.writes).toEqual([`${UNIT}/lessons/02_sorting_hats.json`, `${UNIT}/unit.json`]);
		const saved: Unit = JSON.parse(store.files.get(`${UNIT}/unit.json`) ?? '');
		expect(saved.lessons).toEqual(['lessons/01_socks.json', 'lessons/02_sorting_hats.json']);
	});

	it('writes nothing when the schema refuses the plan', async () => {
		const { store, data } = setup();
		const bad = blankLesson('Sorting hats', 50);
		await expect(data.createLesson(UNIT, 'lessons/02_x.json', bad)).rejects.toThrow(
			'Section 1, What happens is empty.'
		);
		expect(store.writes).toEqual([]);
	});

	it('refuses a plan whose file exists, and leaves the unit alone', async () => {
		const { store, data } = setup();
		store.files.set(`${UNIT}/lessons/02_x.json`, '{}\n');
		await expect(data.createLesson(UNIT, 'lessons/02_x.json', plan())).rejects.toBeInstanceOf(
			ConflictError
		);
		expect(store.writes).toEqual([]);
	});

	it('adds the plan to a unit that changed meanwhile', async () => {
		const { store, data } = setup();
		store.beforeWrite = (path) => {
			store.beforeWrite = null;
			const changed = { ...unit, description: 'Changed elsewhere.' };
			store.files.set(path, dump(changed));
		};
		await data.createLesson(UNIT, 'lessons/02_x.json', plan());
		const saved: Unit = JSON.parse(store.files.get(`${UNIT}/unit.json`) ?? '');
		expect(saved.description).toBe('Changed elsewhere.');
		expect(saved.lessons).toEqual(['lessons/01_socks.json', 'lessons/02_x.json']);
	});

	it('says the plan is saved when the unit cannot be written', async () => {
		const { store, data } = setup();
		store.writeJson = async () => {
			throw new Error('Disk full.');
		};
		await expect(data.createLesson(UNIT, 'lessons/02_x.json', plan())).rejects.toThrow(
			/02_x is saved, but adding it to .*unit\.json failed: Disk full\./
		);
		expect(store.files.has(`${UNIT}/lessons/02_x.json`)).toBe(true);
	});
});

describe('Data.createUnit', () => {
	it('starts an empty folder with the starter schemas, then writes the unit', async () => {
		const store = new MemoryStore(new Map([['README.md', '']]));
		const data = new Data(store);
		expect(await data.units()).toEqual([]);
		await data.createUnit('subjects/dt/units/products', blankUnit('Products', 'D&T', ''));
		expect(store.writes).toEqual([
			'schemas/calendar.schema.json',
			'schemas/evaluation.schema.json',
			'schemas/lesson.schema.json',
			'schemas/offering.schema.json',
			'schemas/outcome.schema.json',
			'schemas/unit.schema.json',
			'subjects/dt/units/products/unit.json'
		]);
		expect((await data.units()).map((u) => u.dir)).toEqual(['subjects/dt/units/products']);
		expect((await data.schemas()).has('lesson.schema.json')).toBe(true);
	});

	it('checks the first unit against the starter schemas', async () => {
		const store = new MemoryStore(new Map());
		const data = new Data(store);
		await expect(data.createUnit('subjects/dt/units/x', blankUnit('', 'D&T', ''))).rejects.toThrow(
			'Unit title is empty.'
		);
		expect(store.writes).not.toContain('subjects/dt/units/x/unit.json');
	});

	it('gives files that already have plans no schemas', async () => {
		const store = new MemoryStore(new Map([['offerings/2030_y8.json', '{}\n']]));
		await new Data(store).createUnit('subjects/dt/units/x', blankUnit('X', 'D&T', ''));
		expect(store.writes).toEqual(['subjects/dt/units/x/unit.json']);
	});

	it('refuses a unit whose file exists', async () => {
		const { store, data } = setup();
		await expect(data.createUnit(UNIT, blankUnit('Again', 'S', ''))).rejects.toBeInstanceOf(
			ConflictError
		);
		expect(store.writes).toEqual([]);
	});
});

describe('Data.saveOffering', () => {
	const PATH = 'offerings/2030_y7_class1.json';
	const offering = (): Offering => ({
		id: '2030-y7-class1',
		year: 2030,
		subject: 'subjects/sorting',
		units: [{ unit: 'units/sorting_things', term: 'Term 1' }]
	});
	const offeringSchema = {
		$schema: 'https://json-schema.org/draft/2020-12/schema',
		type: 'object',
		properties: {
			units: {
				type: 'array',
				minItems: 1,
				items: { type: 'object', properties: { lessons: { type: 'array', minItems: 1 } } }
			}
		}
	};

	function withOffering() {
		const { store, data } = setup(false);
		store.files.set(PATH, dump(offering()));
		store.files.set('schemas/offering.schema.json', JSON.stringify(offeringSchema));
		return { store, data };
	}

	it('writes the class and serves it from the list afterwards', async () => {
		const { store, data } = withOffering();
		const { sha } = await store.readJson<Offering>(PATH);
		await data.offerings();
		const next = { ...offering(), units: [{ unit: 'units/sorting_things', term: 'Term 2' }] };
		await data.saveOffering(PATH, next, sha, 'Edit 2030-y7-class1');
		expect(store.files.get(PATH)).toBe(dump(next));
		expect((await data.offerings())[0][1].units[0].term).toBe('Term 2');
	});

	it('writes nothing when the schema refuses the class', async () => {
		const { store, data } = withOffering();
		const { sha } = await store.readJson<Offering>(PATH);
		const bad = { ...offering(), units: [] };
		await expect(data.saveOffering(PATH, bad, sha, 'Edit')).rejects.toThrow();
		expect(store.writes).toEqual([]);
	});

	it('refuses a class that changed since it was read', async () => {
		const { store, data } = withOffering();
		const { sha } = await store.readJson<Offering>(PATH);
		store.files.set(PATH, dump({ ...offering(), year_group: 'Year 7' }));
		await expect(data.saveOffering(PATH, offering(), sha, 'Edit')).rejects.toBeInstanceOf(
			ConflictError
		);
	});
});

describe('Data.oneOffs', () => {
	it('lists the subject’s one-offs', async () => {
		const { store, data } = setup(false);
		store.files.set('subjects/sorting/one_offs/first_day/README.md', '# First day\n');
		expect(await data.oneOffs('subjects/sorting')).toEqual(['one_offs/first_day']);
	});
});

describe('Data.registry', () => {
	const point = (id: string) => ({ id, framework: 'NESA', phase: 'P', text: `Text of ${id}` });
	const ids = (registry: Map<string, unknown>) => [...registry.keys()];

	function subject(topic: Unit) {
		const { store, data } = setup(false);
		store.files.set('subjects/sorting/outcome.json', '{}');
		store.files.set(`${UNIT}/unit.json`, dump(topic));
		store.files.set(
			'subjects/sorting/units/strand/unit.json',
			dump({ unit_title: 'Strand', syllabus_registry: [point('ST-1'), point('ST-2')] })
		);
		return data;
	}

	it('follows the unit’s own points with those of the units in links_into', async () => {
		const data = subject({
			...unit,
			syllabus_registry: [point('SO-1')],
			links_into: ['units/strand']
		});
		expect(ids(await data.registry(UNIT))).toEqual(['SO-1', 'ST-1', 'ST-2']);
	});

	it('gives a revision unit the points of the units it revises', async () => {
		const data = subject({ unit_title: 'Revision', revises: ['units/strand'] });
		expect(ids(await data.registry(UNIT))).toEqual(['ST-1', 'ST-2']);
	});

	it('is the unit’s own points where it names no other unit', async () => {
		const data = subject({ ...unit, syllabus_registry: [point('SO-1')] });
		expect(ids(await data.registry(UNIT))).toEqual(['SO-1']);
	});

	it('finds the units on both ends of a links_into', async () => {
		const data = subject({ ...unit, links_into: ['units/strand'] });
		const strand = 'subjects/sorting/units/strand';
		expect((await data.linkedUnits(UNIT)).map((x) => x.dir)).toEqual([strand]);
		expect((await data.linkingUnits(strand)).map((x) => x.dir)).toEqual([UNIT]);
		expect(await data.linkingUnits(UNIT)).toEqual([]);
	});
});

describe('Data.calendars and classDeliveries', () => {
	const cal = { year: 2030, periods: [{ id: 'P1' }], terms: [] };
	const record = (lesson: string) =>
		dump({ offering: '2030-y8', lesson, deliveries: [{ taught: '2030-02-04' }] });

	it('reads only calendar/<year>.json files, and one class’s records', async () => {
		const store = new MemoryStore(
			new Map([
				['calendar/2030.json', dump(cal)],
				['calendar/notes.json', '{}'],
				['offerings/2030_y8.json', '{}'],
				['offerings/2030_y8/taught/units/a/lessons/01.json', record('units/a/lessons/01.json')],
				['offerings/2030_y8/taught/units/a/lessons/01.md', ''],
				['offerings/2030_y9/taught/units/a/lessons/01.json', record('units/a/lessons/01.json')]
			])
		);
		const data = new Data(store);
		expect([...(await data.calendars()).keys()]).toEqual(['calendar/2030.json']);
		const held = await data.classDeliveries('offerings/2030_y8.json');
		expect(held.map((h) => h.path)).toEqual(['offerings/2030_y8/taught/units/a/lessons/01.json']);
		expect(held[0].record.deliveries[0].taught).toBe('2030-02-04');
	});

	it('reads one class’s records for one unit, by path, and none for another subject', async () => {
		const store = new MemoryStore(
			new Map([
				['offerings/2030_y8.json', dump({ id: '2030-y8', subject: 'subjects/sorting' })],
				['offerings/2030_y9.json', dump({ id: '2030-y9', subject: 'subjects/other' })],
				['offerings/2030_y8/taught/units/a/lessons/01.json', record('units/a/lessons/01.json')],
				['offerings/2030_y8/taught/units/a/lessons/swap.json', record('units/a/lessons/swap.json')],
				['offerings/2030_y8/taught/units/ab/lessons/01.json', record('units/ab/lessons/01.json')],
				['offerings/2030_y9/taught/units/a/lessons/01.json', record('units/a/lessons/01.json')]
			])
		);
		const data = new Data(store);
		const held = await data.unitDeliveries('offerings/2030_y8.json', 'subjects/sorting/units/a');
		expect(held.map((h) => h.ref)).toEqual(['lessons/01.json', 'lessons/swap.json']);
		expect(await data.unitDeliveries('offerings/2030_y9.json', 'subjects/sorting/units/a')).toEqual(
			[]
		);
	});

	it('creates a new year’s calendar, then saves over it', async () => {
		const store = new MemoryStore(new Map());
		const data = new Data(store);
		const sha = await data.saveCalendar(cal, null, 'Add 2030 calendar');
		await data.saveCalendar({ ...cal, terms: [] }, sha, 'Edit 2030 calendar');
		expect(store.writes).toEqual(['calendar/2030.json', 'calendar/2030.json']);
		await expect(data.saveCalendar(cal, null, 'again')).rejects.toBeInstanceOf(ConflictError);
	});
});

describe('Data.unitEvaluation', () => {
	const UNIT_A = 'subjects/sorting/units/a';
	const PATH = 'offerings/2030_y8/evaluations/units/a/evaluation.json';
	const y8: Offering = { id: '2030-y8', subject: 'subjects/sorting' } as Offering;
	const draft = {
		worked: 'The sock pile.',
		could_change: '',
		student_voice: '',
		by: 'Ms Example',
		date: '2030-06-27'
	};

	function evaluations(withSchema = true) {
		const files = new Map([
			['offerings/2030_y8.json', dump(y8)],
			['offerings/2030_y9.json', dump({ id: '2030-y9', subject: 'subjects/other' })]
		]);
		if (withSchema) {
			files.set(
				'schemas/evaluation.schema.json',
				JSON.stringify(STARTER_SCHEMAS['evaluation.schema.json'])
			);
		}
		const store = new MemoryStore(files);
		return { store, data: new Data(store) };
	}

	it('is null until the class has one, then reads it', async () => {
		const { store, data } = evaluations();
		expect(await data.unitEvaluation('offerings/2030_y8.json', UNIT_A)).toBeNull();
		await data.saveUnitEvaluation('offerings/2030_y8.json', y8, UNIT_A, null, draft);
		expect(store.writes).toEqual([PATH]);
		const held = await data.unitEvaluation('offerings/2030_y8.json', UNIT_A);
		expect(held?.doc).toEqual({
			offering: '2030-y8',
			unit: 'units/a',
			worked: 'The sock pile.',
			by: 'Ms Example',
			date: '2030-06-27'
		});
	});

	it('is null for a class that teaches another subject', async () => {
		const { store, data } = evaluations();
		store.files.set('offerings/2030_y9/evaluations/units/a/evaluation.json', '{}');
		expect(await data.unitEvaluation('offerings/2030_y9.json', UNIT_A)).toBeNull();
	});

	it('saves over what it wrote, and refuses when the file changed meanwhile', async () => {
		const { store, data } = evaluations();
		const first = await data.saveUnitEvaluation('offerings/2030_y8.json', y8, UNIT_A, null, draft);
		const second = await data.saveUnitEvaluation('offerings/2030_y8.json', y8, UNIT_A, first, {
			...draft,
			student_voice: 'They liked sorting.'
		});
		expect(second.doc.student_voice).toBe('They liked sorting.');
		store.files.set(PATH, dump({ ...second.doc, worked: 'Changed elsewhere.' }));
		await expect(
			data.saveUnitEvaluation('offerings/2030_y8.json', y8, UNIT_A, second, draft)
		).rejects.toBeInstanceOf(ConflictError);
	});

	it('refuses a first evaluation when one appeared meanwhile', async () => {
		const { store, data } = evaluations();
		store.files.set(PATH, '{}');
		await expect(
			data.saveUnitEvaluation('offerings/2030_y8.json', y8, UNIT_A, null, draft)
		).rejects.toBeInstanceOf(ConflictError);
	});

	it('writes nothing when the schema refuses it, and saves unchecked without one', async () => {
		const { store, data } = evaluations();
		await expect(
			data.saveUnitEvaluation('offerings/2030_y8.json', y8, UNIT_A, null, {
				...draft,
				date: 'June'
			})
		).rejects.toThrow();
		expect(store.writes).toEqual([]);
		const bare = evaluations(false);
		await bare.data.saveUnitEvaluation('offerings/2030_y8.json', y8, UNIT_A, null, {
			...draft,
			date: 'June'
		});
		expect(bare.store.writes).toEqual([PATH]);
	});
});

describe('Data.logo', () => {
	it('takes the first logo it finds, as a data URL', async () => {
		const data = new Data(new MemoryStore(new Map([['assets/logo.svg', '<svg/>']])));
		expect(await data.logo()).toBe(`data:image/svg+xml;base64,${btoa('<svg/>')}`);
	});

	it('is null where the files hold no logo', async () => {
		expect(await new Data(new MemoryStore(new Map())).logo()).toBeNull();
	});
});
