import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { dump } from './format.ts';
import { STARTER_SCHEMAS } from './starter.ts';
import {
	evaluationPath,
	evaluationUnitRef,
	fromEvaluationDraft,
	hasWords,
	toEvaluationDraft,
	type UnitEvaluation
} from './unitEvaluation.ts';
import { Schemas } from './validate.ts';

const text = readFileSync(new URL('./fixtures/evaluation.json', import.meta.url), 'utf-8');
const fixture = (): UnitEvaluation => JSON.parse(text);
const schemas = new Schemas(STARTER_SCHEMAS);

describe('where an evaluation lives', () => {
	it('sits beside the class, under the unit’s path relative to its subject', () => {
		expect(evaluationPath('offerings/2030_y8.json', 'subjects/food/units/bread')).toBe(
			'offerings/2030_y8/evaluations/units/bread/evaluation.json'
		);
		expect(evaluationUnitRef('subjects/food/units/bread/')).toBe('units/bread');
	});

	it('keeps a course level beneath the subject out of the path', () => {
		expect(evaluationPath('offerings/2030_y12.json', 'subjects/ec/hsc/units/data_vis')).toBe(
			'offerings/2030_y12/evaluations/units/data_vis/evaluation.json'
		);
	});

	it('works for a revision unit, and is null for a unit under neither', () => {
		expect(evaluationUnitRef('subjects/food/revision/term_1')).toBe('revision/term_1');
		expect(evaluationPath('offerings/2030_y8.json', 'subjects/food/other/bread')).toBeNull();
	});
});

describe('editing an evaluation', () => {
	it('saves an untouched draft as the same bytes', () => {
		const doc = fixture();
		const next = fromEvaluationDraft(doc, toEvaluationDraft(doc), 'ignored', 'ignored');
		expect(dump(next)).toBe(text);
	});

	it('keeps the file’s key order, and puts a new key at its schema place', () => {
		const doc: UnitEvaluation = {
			unit: 'units/bread',
			offering: '2030-y8',
			date: '2030-06-27',
			worked: 'Tasting.'
		};
		const draft = { ...toEvaluationDraft(doc), by: 'Ms Example', student_voice: 'Liked it.' };
		const next = fromEvaluationDraft(doc, draft, '2030-y8', 'units/bread');
		expect(Object.keys(next)).toEqual([
			'unit',
			'offering',
			'date',
			'worked',
			'student_voice',
			'by'
		]);
	});

	it('removes a heading cleared to empty, unless the file held it empty', () => {
		const doc: UnitEvaluation = { ...fixture(), student_voice: '' };
		const draft = { ...toEvaluationDraft(doc), worked: '   ' };
		const next = fromEvaluationDraft(doc, draft, '', '');
		expect('worked' in next).toBe(false);
		expect(next.student_voice).toBe('');
	});

	it('trims and normalises a changed heading, and leaves an unchanged one exactly as it was', () => {
		const doc: UnitEvaluation = { ...fixture(), worked: 'Kept as it was.  ' };
		const draft = {
			...toEvaluationDraft(doc),
			could_change: '  Start earlier.\r\n\r\nAsk more.\n'
		};
		const next = fromEvaluationDraft(doc, draft, '', '');
		expect(next.worked).toBe('Kept as it was.  ');
		expect(next.could_change).toBe('Start earlier.\n\nAsk more.');
	});

	it('copies a key the editor does not know through', () => {
		const doc = { ...fixture(), reviewed_by: 'Head of department' };
		const next = fromEvaluationDraft(doc, toEvaluationDraft(doc), '', '');
		expect(next.reviewed_by).toBe('Head of department');
		expect(Object.keys(next).at(-1)).toBe('reviewed_by');
	});

	it('starts a class’s first evaluation signed with the teacher and the day', () => {
		const draft = toEvaluationDraft(null, { by: 'Ms Example', date: '2030-06-27' });
		expect(draft).toEqual({
			worked: '',
			could_change: '',
			student_voice: '',
			by: 'Ms Example',
			date: '2030-06-27'
		});
		expect(hasWords(draft)).toBe(false);
		const next = fromEvaluationDraft(
			null,
			{ ...draft, worked: 'The demo.' },
			'2030-y8',
			'units/bread'
		);
		expect(next).toEqual({
			offering: '2030-y8',
			unit: 'units/bread',
			worked: 'The demo.',
			by: 'Ms Example',
			date: '2030-06-27'
		});
		expect(Object.keys(next)).toEqual(['offering', 'unit', 'worked', 'by', 'date']);
	});
});

describe('the starter schema', () => {
	it('accepts what the editor writes, and a first evaluation with no words yet', () => {
		expect(schemas.validate('evaluation.schema.json', fixture())).toEqual([]);
		const bare = fromEvaluationDraft(null, toEvaluationDraft(null), '2030-y8', 'units/bread');
		expect(schemas.validate('evaluation.schema.json', bare)).toEqual([]);
	});

	it('refuses a unit path outside units/ and revision/, and a date that is not one', () => {
		const bad = { ...fixture(), unit: 'bread', date: '27/06/2030' };
		const problems = schemas.validate('evaluation.schema.json', bad).map((p) => p.path);
		expect(problems.sort()).toEqual(['date', 'unit']);
	});
});
