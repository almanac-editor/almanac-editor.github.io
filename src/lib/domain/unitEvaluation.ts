/**
 * Unit evaluations: one class's evaluation of one unit, written when the unit
 * ends. Three headings of prose, What worked, What could change and Student
 * voice, then Evaluation by: who wrote it and when. It belongs to the class,
 * so it sits beside the offering, under the unit's path relative to its
 * subject, the path the offering's `units` list names it by:
 *
 *     offerings/2026_y10_class1.json
 *     offerings/2026_y10_class1/evaluations/units/analysing_data/evaluation.json
 *
 * Follows the data repo's `schemas/evaluation.schema.json`. No script there
 * reads it; the Program prints it.
 *
 * Editing it never disturbs the file: keys keep the order the file had, a new
 * key goes in at its schema position, an optional field cleared to empty is
 * removed unless the file already held it empty, and a heading left as it was
 * is written back exactly as it was.
 */

import {
	classDir,
	lessonRef,
	type Delivery,
	type DeliveryRecord,
	type FeedbackStatus
} from './deliveries.ts';
import { normaliseText } from './format.ts';
import { keysOf, ordered, setField } from './lessonEdit.ts';
import { termOf } from './schedule.ts';
import type { SchoolCalendar } from './types.ts';

export interface UnitEvaluation {
	offering: string;
	unit: string;
	worked?: string;
	could_change?: string;
	student_voice?: string;
	by?: string;
	date?: string;
	[key: string]: unknown;
}

/** Schema order, for placing keys a file did not already have. */
const EVALUATION_ORDER = [
	'offering',
	'unit',
	'worked',
	'could_change',
	'student_voice',
	'by',
	'date'
];

/** The three headings, in the order they are written and printed. */
export const HEADINGS = ['worked', 'could_change', 'student_voice'] as const;
export type Heading = (typeof HEADINGS)[number];

/**
 * The unit's path relative to its subject, as an evaluation and an
 * offering's `units` list name it. Null for a unit under neither `units/`
 * nor `revision/`.
 *
 * `subjects/x/units/bread` -> `units/bread`
 */
export function evaluationUnitRef(unitDir: string): string | null {
	const ref = lessonRef(`${unitDir.replace(/\/+$/, '')}/`)?.ref.replace(/\/+$/, '');
	return ref && ref.includes('/') ? ref : null;
}

/**
 * Where one class's evaluation of one unit lives, written or not. Null for a
 * unit under neither `units/` nor `revision/`. Whether the class teaches the
 * unit's subject is the caller's to check.
 */
export function evaluationPath(offeringPath: string, unitDir: string): string | null {
	const ref = evaluationUnitRef(unitDir);
	return ref ? `${classDir(offeringPath)}/evaluations/${ref}/evaluation.json` : null;
}

export interface EvaluationDraft {
	worked: string;
	could_change: string;
	student_voice: string;
	by: string;
	date: string;
}

const str = (value: unknown) => (typeof value === 'string' ? value : '');

/**
 * The editor's draft of an evaluation. A class with none yet starts with
 * empty headings, signed with `fresh`: usually the teacher and today.
 */
export function toEvaluationDraft(
	evaluation: UnitEvaluation | null,
	fresh: { by: string; date: string } = { by: '', date: '' }
): EvaluationDraft {
	if (!evaluation) return { worked: '', could_change: '', student_voice: '', ...fresh };
	return {
		worked: str(evaluation.worked),
		could_change: str(evaluation.could_change),
		student_voice: str(evaluation.student_voice),
		by: str(evaluation.by),
		date: str(evaluation.date)
	};
}

/**
 * The evaluation the draft makes. `original` is the file as read, or null for
 * a class's first; a new one names `offering` and `unit`. A field the draft
 * leaves as it was keeps its exact text; one that changed has its line
 * endings normalised and its ends trimmed.
 */
export function fromEvaluationDraft(
	original: UnitEvaluation | null,
	draft: EvaluationDraft,
	offering: string,
	unit: string
): UnitEvaluation {
	const before: Record<string, unknown> = original ?? {};
	const next: Record<string, unknown> = original ? { ...original } : { offering, unit };
	for (const key of [...HEADINGS, 'by', 'date'] as const) {
		const value = draft[key] === str(before[key]) ? draft[key] : normaliseText(draft[key]).trim();
		setField(next, before, key, value, true);
	}
	return ordered(next, keysOf(original ?? undefined), EVALUATION_ORDER) as UnitEvaluation;
}

/** Whether any heading holds words: a draft with none has nothing to save. */
export function hasWords(draft: EvaluationDraft): boolean {
	return HEADINGS.some((key) => draft[key].trim() !== '');
}

/** One line beside the unit evaluation: a lesson's feedback item or deviation. */
export interface Prompt {
	/** The lesson's path relative to the unit, for its number and link. */
	ref: string;
	/** The lesson's title as taught, or as it stands where no plan was kept. */
	title: string;
	/** The date the lesson ran, or null where it was never recorded. */
	taught: string | null;
	text: string;
	/** A feedback item's change for next time. */
	change?: string;
	/** A feedback item's status: open, applied or declined. */
	status?: FeedbackStatus;
}

/**
 * What the teacher has already said about this class's run of the unit, to
 * read while writing its evaluation: every feedback item, whatever its
 * status, and every deviation, in lesson order and then in the order taught.
 * Nothing here is copied into the evaluation. With `term`, only deliveries in
 * that term count (an undated one always does), as the coverage page counts
 * a unit the class takes in more than one term.
 */
export function evaluationPrompts(
	held: { ref: string; record: DeliveryRecord }[],
	titleOf: (ref: string) => string,
	term: string | null = null,
	calendars: SchoolCalendar[] = []
): { feedback: Prompt[]; deviations: Prompt[] } {
	const inTerm = (d: Delivery) => {
		if (term === null || !d.taught) return true;
		const at = termOf(d.taught, calendars);
		return !at || at.term.name === term;
	};
	const feedback: Prompt[] = [];
	const deviations: Prompt[] = [];
	const sorted = [...held].sort((a, b) => (a.ref < b.ref ? -1 : a.ref > b.ref ? 1 : 0));
	for (const { ref, record } of sorted) {
		for (const delivery of record.deliveries.filter(inTerm)) {
			const line = {
				ref,
				title: delivery.plan?.title ?? titleOf(ref),
				taught: delivery.taught ?? null
			};
			const deviation = delivery.deviations?.trim();
			if (deviation) deviations.push({ ...line, text: deviation });
			for (const item of delivery.feedback ?? []) {
				feedback.push({
					...line,
					text: item.issue,
					...(item.change?.trim() ? { change: item.change.trim() } : {}),
					status: item.status
				});
			}
		}
	}
	return { feedback, deviations };
}
