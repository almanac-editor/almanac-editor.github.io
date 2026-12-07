import { describe, expect, it } from 'vitest';
import type { DeliveryRecord } from './deliveries.ts';
import { paragraphs, programDocument, type ProgramInput } from './programDocument.ts';
import type { Lesson, Offering, SchoolCalendar, Unit } from './types.ts';

const plan = (title: string, ids: string[] = [], more: Partial<Lesson> = {}): Lesson => ({
	title,
	description: `${title}, described.`,
	duration_minutes: 50,
	sections: [
		{ label: 'Warm-up', section: 'Odd sock out.', duration_minutes: 10 },
		{ section: 'Sort the pile.', duration_minutes: 40 }
	],
	learning_intentions: ['Sort by one rule'],
	success_criteria: ['I can say my rule'],
	curriculum_links: ids.map((id) => ({
		framework: 'NESA',
		id,
		coverage: 'full',
		mode: 'developed'
	})),
	assessment: { formative: 'Watch each pair.', evidence: ['A sorted pile'] },
	resources: [{ name: 'Sock pile', notes: 'Forty socks.' }],
	...more
});

const unit: Unit = {
	unit_title: 'Sorting socks',
	description: 'Sorting by colour and size.',
	indicative_hours: 10,
	applicable_outcomes: ['SK-1', 'SK-9'],
	overarching_questions: ['What makes a rule?'],
	references: ['Darn, A. (2020). *Socks*. Heel Press.'],
	syllabus_registry: [
		{ id: 'SK-C01', framework: 'NESA', phase: 'Sorting', text: 'Sort by colour' },
		{ id: 'SK-C02', framework: 'NESA', phase: 'Sorting', text: 'Sort by size' }
	],
	lessons: ['lessons/01_colour.json', 'lessons/02_size.json']
};

const offering: Offering = {
	id: '2030-y7-a',
	year: 2030,
	subject: 'subjects/socks',
	units: [{ unit: 'units/sorting', term: 'Term 1' }]
};

const record = (lesson: string, deliveries: DeliveryRecord['deliveries']): DeliveryRecord => ({
	offering: offering.id,
	lesson,
	deliveries
});

const input = (more: Partial<ProgramInput> = {}): ProgramInput => ({
	unit,
	offering,
	className: 'Year 7 A',
	subject: 'Socks',
	term: 'Term 1',
	termFilter: null,
	refs: ['lessons/01_colour.json', 'lessons/02_size.json'],
	plans: new Map([
		['lessons/01_colour.json', plan('Colour today', ['SK-C01'])],
		['lessons/02_size.json', plan('Size', ['SK-C02'])]
	]),
	held: [],
	calendars: [],
	registry: unit.syllabus_registry!,
	tasks: [],
	outcomes: [{ code: 'SK-1', text: 'Sorts things' }],
	evaluation: null,
	...more
});

describe('the Program', () => {
	it('carries the unit’s overview', () => {
		const p = programDocument(input());
		expect(p.unit).toBe('Sorting socks');
		expect(p.summary).toBe('Sorting by colour and size.');
		expect(p.duration).toBe('10 hours');
		expect(p.outcomes).toEqual([
			{ id: 'SK-1', text: 'Sorts things' },
			{ id: 'SK-9', text: null }
		]);
		expect(p.questions).toEqual(['What makes a rule?']);
		expect(p.references).toEqual([
			{ number: 1, citation: 'Darn, A. (2020). *Socks*. Heel Press.' }
		]);
	});

	it('sets out the overview, adjustments and assessment as the planner did', () => {
		const p = programDocument(
			input({
				unit: {
					...unit,
					indicative_hours: undefined,
					overview: '## Unit overview\n\nBig idea one.\n\nKey concept two.',
					differentiation: { support: 'Sock cards.', extension: '', eald: 'Colour words.' },
					assessments: [{ title: 'Sort-off', assessment_type: 'AOL', weight: 20 }]
				},
				tasks: [{ title: 'Sort-off', assessment_type: 'AOL', weight: 20 }]
			})
		);
		expect(p.duration).toBe('1.7 hours of class time, 2 lessons');
		expect(p.overview).toEqual(['Big idea one.', 'Key concept two.']);
		expect(p.adjustments).toEqual([
			{ label: 'Support', text: 'Sock cards.' },
			{ label: 'EAL/D', text: 'Colour words.' }
		]);
		expect(p.assessments[0]).toMatchObject({ type: 'Assessment of learning', weight: 20 });
	});

	it('lays a taught lesson out from the plan its record kept, with its register', () => {
		const held = [
			{
				ref: 'lessons/01_colour.json',
				record: record('units/sorting/lessons/01_colour.json', [
					{
						taught: '2030-02-03',
						by: 'Ms Example',
						deviations: 'Ran short.',
						plan: plan('Colour as taught', ['SK-C01']),
						feedback: [{ issue: 'Too few socks', change: 'Bring sixty', status: 'open' }]
					}
				])
			}
		];
		const [first, second] = programDocument(input({ held })).lessons;
		expect(first.title).toBe('Colour as taught');
		expect(first.asTaught).toBe(true);
		expect(first.number).toBe('01');
		expect(first.dotPoints).toEqual([{ id: 'SK-C01', text: 'Sort by colour' }]);
		// A step goes by its label, or by its text where it has none.
		expect(first.steps).toEqual([
			{ label: 'Warm-up', minutes: 10 },
			{ label: 'Sort the pile.', minutes: 40 }
		]);
		expect(first.resources).toEqual(['Sock pile: Forty socks.']);
		expect(first.register).toEqual([
			{ taught: '2030-02-03', by: 'Ms Example', deviations: 'Ran short.' }
		]);
		expect(first.feedback).toEqual([
			{ issue: 'Too few socks', change: 'Bring sixty', status: 'open' }
		]);
		// Not taught: today's plan, an empty register.
		expect(second.title).toBe('Size');
		expect(second.asTaught).toBe(false);
		expect(second.register).toEqual([]);
	});

	it('puts a lesson taught in place of one after the class’s list', () => {
		const held = [
			{
				ref: 'lessons/05_spare.json',
				record: record('units/sorting/lessons/05_spare.json', [{ taught: '2030-02-04' }])
			}
		];
		const plans = new Map(input().plans);
		plans.set('lessons/05_spare.json', plan('Spare'));
		const lessons = programDocument(input({ held, plans })).lessons;
		expect(lessons.map((l) => l.ref)).toEqual([
			'lessons/01_colour.json',
			'lessons/02_size.json',
			'lessons/05_spare.json'
		]);
		expect(lessons[2].extra).toBe(true);
	});

	it('traces each dot point to the lessons it is taught in, and whether it has been', () => {
		const asTaught = plan('Colour as taught', [], {
			curriculum_links: [
				{ framework: 'NESA', id: 'SK-C01', coverage: 'partial', mode: 'introduced' }
			]
		});
		const held = [
			{
				ref: 'lessons/01_colour.json',
				record: record('units/sorting/lessons/01_colour.json', [
					{ taught: '2030-02-03', plan: asTaught }
				])
			}
		];
		const trace = programDocument(input({ held })).trace;
		// Lesson 01 by the plan it was taught from; 02 by its plan, not yet taught.
		expect(trace.map((r) => [r.id, r.lessons, r.taught])).toEqual([
			[
				'SK-C01',
				[{ number: '01', title: 'Colour as taught', coverage: 'In part, introduced' }],
				true
			],
			['SK-C02', [{ number: '02', title: 'Size', coverage: 'In full, developed' }], false]
		]);
		expect(trace[0]).toMatchObject({ text: 'Sort by colour', phase: 'Sorting' });
	});

	it('counts only the chosen term’s deliveries where the class takes the unit twice', () => {
		const calendars: SchoolCalendar[] = [
			{
				year: 2030,
				periods: [],
				terms: [
					{ name: 'Term 1', start: '2030-02-01', end: '2030-04-10' },
					{ name: 'Term 2', start: '2030-04-28', end: '2030-07-04' }
				]
			}
		];
		const held = [
			{
				ref: 'lessons/01_colour.json',
				record: record('units/sorting/lessons/01_colour.json', [
					{ taught: '2030-02-03', by: 'A' },
					{ taught: '2030-05-05', by: 'B' }
				])
			}
		];
		const p = programDocument(input({ held, calendars, termFilter: 'Term 2' }));
		expect(p.lessons[0].register.map((r) => r.by)).toEqual(['B']);
	});

	it('lists the gaps: lessons not taught, and no evaluation', () => {
		const gaps = programDocument(input()).gaps;
		expect(gaps.map((g) => g.kind)).toEqual(['not-taught', 'not-taught', 'no-evaluation']);
		// Unwritten, the evaluation's headings still print, empty.
		const p = programDocument(input());
		expect(p.evaluation.headings.map((h) => [h.label, h.paragraphs])).toEqual([
			['What worked', []],
			['What could change', []],
			['Student voice', []]
		]);
		expect(p.evaluation.by).toBeNull();
	});

	it('prints the evaluation as paragraphs, and names a heading left empty', () => {
		const p = programDocument(
			input({
				evaluation: {
					offering: offering.id,
					unit: 'units/sorting',
					worked: 'Pairs.\n\nThe pile.',
					could_change: '',
					student_voice: 'More socks.',
					by: 'Ms Example',
					date: '2030-04-09'
				}
			})
		);
		expect(p.evaluation.headings.map((h) => [h.label, h.paragraphs])).toEqual([
			['What worked', ['Pairs.', 'The pile.']],
			['What could change', []],
			['Student voice', ['More socks.']]
		]);
		expect(p.evaluation.by).toBe('Ms Example');
		expect(p.gaps.filter((g) => g.kind === 'empty-heading').map((g) => g.text)).toEqual([
			'Nothing written under What could change.'
		]);
	});

	it('marks a lesson whose plan is gone', () => {
		const plans = new Map(input().plans);
		plans.set('lessons/02_size.json', null);
		const p = programDocument(input({ plans }));
		expect(p.lessons[1].found).toBe(false);
		expect(p.lessons[1].title).toBe('lessons/02_size.json');
		expect(p.gaps.some((g) => g.kind === 'no-plan')).toBe(true);
	});
});

describe('references', () => {
	it('lists each once, in order, and a lesson cites their numbers', () => {
		const shared = { citation: 'Darn, A. (2020). *Socks*. Heel Press.', used_for: 'Rules.' };
		const plans = new Map([
			[
				'lessons/01_colour.json',
				plan('Colour', [], {
					references: [{ citation: 'Weave, B. (2019). Yarn.', used_for: 'Dyes.' }, shared]
				})
			],
			['lessons/02_size.json', plan('Size', [], { references: [shared] })]
		]);
		const p = programDocument(input({ plans }));
		expect(p.references.map((r) => [r.number, r.citation])).toEqual([
			[1, 'Darn, A. (2020). *Socks*. Heel Press.'],
			[2, 'Weave, B. (2019). Yarn.']
		]);
		expect(p.lessons.map((l) => l.citations)).toEqual([[1, 2], [1]]);
	});
});

describe('paragraphs', () => {
	it('splits on blank lines and trims', () => {
		expect(paragraphs(' a\nb \r\n\r\n c ')).toEqual(['a\nb', 'c']);
		expect(paragraphs(undefined)).toEqual([]);
	});
});
