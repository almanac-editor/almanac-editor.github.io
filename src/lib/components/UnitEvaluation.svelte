<script lang="ts">
	import { beforeNavigate } from '$app/navigation';
	import Icon from './Icon.svelte';
	import type { Data } from '#lib/data.ts';
	import { formatDate, today } from '#lib/domain/deliveries.ts';
	import { AuthError, ConflictError, type Loaded } from '#lib/domain/repo.ts';
	import type { Offering } from '#lib/domain/types.ts';
	import {
		HEADINGS,
		hasWords,
		toEvaluationDraft,
		type EvaluationDraft,
		type Heading,
		type Prompt,
		type UnitEvaluation
	} from '#lib/domain/unitEvaluation.ts';
	import { className } from '#lib/house.ts';
	import { links } from '#lib/links.ts';
	import { session } from '#lib/session.svelte.ts';

	/**
	 * One class's unit evaluation, leading its coverage page: read as prose
	 * until Edit opens the three headings and Evaluation by as fields. Beside
	 * it, what the teacher already said about the unit (feedback, deviations)
	 * and the dot points not taught, to read while writing; nothing is copied
	 * in. Reads the one file on demand and saves it in one write.
	 */
	let {
		data,
		offeringPath,
		offering,
		unitDir,
		t,
		feedback,
		deviations,
		notTaught
	}: {
		data: Data;
		offeringPath: string;
		offering: Offering;
		unitDir: string;
		t: string | null;
		feedback: Prompt[];
		deviations: Prompt[];
		notTaught: { id: string; text: string }[];
	} = $props();

	const LABELS: Record<Heading, string> = {
		worked: 'What worked',
		could_change: 'What could change',
		student_voice: 'Student voice'
	};

	const HINTS: Record<Heading, string> = {
		worked: 'What went well with this class.',
		could_change: 'What to do differently next time the unit runs.',
		student_voice: 'How students responded and what they said. Nothing that identifies a student.'
	};

	/** The file as read: undefined while it loads, null where there is none yet. */
	let held = $state<Loaded<UnitEvaluation> | null | undefined>(undefined);
	let loadError = $state<unknown>(null);
	let editing = $state(false);
	let draft = $state<EvaluationDraft>(toEvaluationDraft(null));
	let opened = $state('');
	let asking = $state(false);
	let saving = $state(false);
	let retry = $state(false);
	let status = $state<{ kind: 'warn' | 'ok'; text: string } | null>(null);

	const where = $derived(
		session.source === 'github'
			? 'on GitHub'
			: session.source === 'folder'
				? 'on disk'
				: 'in the sample lessons'
	);
	const dirty = $derived(editing && JSON.stringify(draft) !== opened);
	const doc = $derived(held?.doc ?? null);
	const written = $derived(!!doc && HEADINGS.some((k) => (doc[k] ?? '').trim()));

	$effect(() => {
		void session.revision;
		const at = { data, offeringPath, unitDir };
		held = undefined;
		loadError = null;
		at.data.unitEvaluation(at.offeringPath, at.unitDir).then(
			(loaded) => (held = loaded),
			(error) => (loadError = error)
		);
	});

	function edit() {
		draft = toEvaluationDraft(doc, { by: session.teacher, date: today() });
		opened = JSON.stringify(draft);
		editing = true;
		asking = false;
		status = null;
	}

	function cancel() {
		if (dirty && !asking) {
			asking = true;
			return;
		}
		editing = false;
		asking = false;
		retry = false;
		status = null;
	}

	async function save() {
		if (saving || held === undefined) return;
		if (draft.date && !/^\d{4}-\d{2}-\d{2}$/.test(draft.date)) {
			status = { kind: 'warn', text: 'Give the date as a whole date, or leave it empty.' };
			return;
		}
		saving = true;
		status = null;
		try {
			// After a conflict, read the file afresh, so this save goes over the latest version.
			if (retry) {
				data.store.refresh();
				held = await data.unitEvaluation(offeringPath, unitDir);
			}
			if (draft.by.trim()) session.rememberTeacher(draft.by.trim());
			held = await data.saveUnitEvaluation(
				offeringPath,
				offering,
				unitDir,
				held ?? null,
				$state.snapshot(draft)
			);
			editing = false;
			retry = false;
			status = { kind: 'ok', text: `Saved ${where}.` };
		} catch (error) {
			if (error instanceof ConflictError) {
				retry = true;
				status = {
					kind: 'warn',
					text: `Not saved: ${className(offering)}’s evaluation of this unit changed ${where} since it was read. Your text is still here; save again to put it over the latest version.`
				};
			} else if (error instanceof AuthError) {
				status = {
					kind: 'warn',
					text: 'Not saved. GitHub no longer accepts the token. Copy your text, then add a new token in Settings.'
				};
			} else status = { kind: 'warn', text: `Not saved. ${(error as Error).message}` };
		} finally {
			saving = false;
		}
	}

	function onkeydown(event: KeyboardEvent) {
		if (editing && (event.metaKey || event.ctrlKey) && event.key === 's') {
			event.preventDefault();
			save();
		}
	}

	beforeNavigate(({ cancel: stay, willUnload }) => {
		if (
			dirty &&
			!willUnload &&
			!confirm('Leave without saving? Your unit evaluation will be lost.')
		) {
			stay();
		}
	});

	/** Paragraphs, split at blank lines; single line breaks stay as written. */
	const paragraphs = (text: string) =>
		text
			.split(/\n\s*\n/)
			.map((p) => p.trim())
			.filter(Boolean);

	/** `lessons/03_hats.json` -> `03`; null for a name with no number. */
	const numberOf = (ref: string) => ref.split('/').pop()?.match(/^\d+/)?.[0] ?? null;

	const STATUS: Record<string, string> = { open: 'Open', applied: 'Applied', declined: 'Declined' };

	/** How many prompts of each kind show before "more". */
	const SHOWN = 4;
</script>

<svelte:window {onkeydown} onbeforeunload={(e) => dirty && e.preventDefault()} />

{#snippet promptLine(p: Prompt)}
	<span class="pn">{numberOf(p.ref) ?? ''}</span>
	<div class="pt">
		<p>{p.text}</p>
		{#if p.change}<p class="change"><strong>Change:</strong> {p.change}</p>{/if}
		<span class="by">
			<a href={links.lesson(unitDir, p.ref, offeringPath, t)}>{p.title}</a>
			· {[p.taught ? formatDate(p.taught) : 'date not recorded', p.status && STATUS[p.status]]
				.filter(Boolean)
				.join(' · ')}
		</span>
	</div>
{/snippet}

{#snippet promptList(items: Prompt[], kind: string)}
	<ul class="prompts">
		{#each items.slice(0, SHOWN) as p, i (i)}
			<li class:done={p.status && p.status !== 'open'}>{@render promptLine(p)}</li>
		{/each}
	</ul>
	{#if items.length > SHOWN}
		<details class="more">
			<summary>{items.length - SHOWN} more {kind}</summary>
			<ul class="prompts">
				{#each items.slice(SHOWN) as p, i (i)}
					<li class:done={p.status && p.status !== 'open'}>{@render promptLine(p)}</li>
				{/each}
			</ul>
		</details>
	{/if}
{/snippet}

<section class="evaluation" aria-labelledby="evaluation-h">
	<div class="top">
		<h2 id="evaluation-h">Unit evaluation</h2>
		{#if held !== undefined && !editing && written}
			<button type="button" class="btn" onclick={edit} disabled={!session.active}>
				<Icon name="pencil" size={16} /> Edit
			</button>
		{/if}
	</div>

	<div class="split">
		<div class="body">
			{#if loadError}
				<div class="msg warn">
					<div>
						Could not read the unit evaluation: {(loadError as Error)?.message ?? loadError}
					</div>
				</div>
			{:else if held === undefined}
				<div class="loading" aria-label="Loading the unit evaluation">
					<span></span><span></span><span></span>
				</div>
			{:else if editing}
				<form
					onsubmit={(event) => {
						event.preventDefault();
						save();
					}}
				>
					{#each HEADINGS as key (key)}
						<label class="field">
							<span>{LABELS[key]}</span>
							<textarea class="prose-field" bind:value={draft[key]} placeholder={HINTS[key]}
							></textarea>
						</label>
					{/each}
					<div class="sign-fields">
						<label class="field grow">
							<span>Evaluation by</span>
							<input
								type="text"
								bind:value={draft.by}
								autocomplete="name"
								placeholder="Your name"
							/>
						</label>
						<label class="field">
							<span>Date</span>
							<input type="date" bind:value={draft.date} />
						</label>
					</div>
					{#if status?.kind === 'warn'}<div class="msg warn"><div>{status.text}</div></div>{/if}
					{#if asking}
						<div class="ask" role="alert">
							<p><strong>Undo your changes?</strong> What you typed since Edit will be lost.</p>
							<div class="actions">
								<button type="button" class="primary" onclick={() => (asking = false)}>
									Keep my changes
								</button>
								<button type="button" class="btn discard" onclick={cancel}>Undo my changes</button>
							</div>
						</div>
					{:else}
						<div class="actions">
							<button
								type="submit"
								class="primary"
								disabled={saving || !hasWords(draft) || !session.active}
							>
								<Icon name="check" size={16} />
								{saving ? 'Saving…' : 'Save'}
								<kbd>Ctrl S</kbd>
							</button>
							<button type="button" class="quiet" onclick={cancel}>Cancel</button>
							{#if !hasWords(draft)}
								<span class="hint">Write under at least one heading to save.</span>
							{/if}
						</div>
					{/if}
				</form>
			{:else if written && doc}
				{#each HEADINGS as key (key)}
					<h3>{LABELS[key]}</h3>
					{#each paragraphs(doc[key] ?? '') as p, i (i)}
						<p class="prose">{p}</p>
					{:else}
						<p class="prose empty">Nothing written under this heading yet.</p>
					{/each}
				{/each}
				{#if doc.by || doc.date}
					<p class="sign">
						{[`Evaluation by ${doc.by ?? 'no one named'}`, doc.date && formatDate(doc.date)]
							.filter(Boolean)
							.join(' · ')}
					</p>
				{/if}
				{#if status?.kind === 'ok'}<div class="msg ok"><div>{status.text}</div></div>{/if}
			{:else}
				<p class="lede">
					Not written yet. When the unit ends, write what worked, what could change and what
					students said about {className(offering)}’s run of it. The feedback and dot points beside
					it are there to read while you write.
				</p>
				<button type="button" class="primary" onclick={edit} disabled={!session.active}>
					<Icon name="pencil" size={16} /> Write the unit evaluation
				</button>
			{/if}
		</div>

		<aside class="side" aria-label="To read while writing">
			<h3>Feedback from this unit <span class="n">{feedback.length}</span></h3>
			{#if feedback.length}
				{@render promptList(feedback, 'feedback items')}
			{:else}
				<p class="none">No feedback recorded for this unit’s lessons.</p>
			{/if}

			<h3>What changed on the day <span class="n">{deviations.length}</span></h3>
			{#if deviations.length}
				{@render promptList(deviations, 'lessons')}
			{:else}
				<p class="none">No lesson recorded as run differently from its plan.</p>
			{/if}

			<h3>Not taught <span class="n">{notTaught.length}</span></h3>
			{#if notTaught.length}
				<ul class="points">
					{#each notTaught as point (point.id)}
						<li><span class="id">{point.id}</span><span>{point.text}</span></li>
					{/each}
				</ul>
			{:else}
				<p class="none">Every dot point taught so far, or still to come.</p>
			{/if}
		</aside>
	</div>
</section>

<style>
	.evaluation {
		margin-bottom: 44px;
	}

	.top {
		display: flex;
		align-items: baseline;
		justify-content: space-between;
		gap: 12px;
		padding-bottom: 10px;
		margin-bottom: 16px;
		border-bottom: 2px solid var(--ink);
	}

	.split {
		display: grid;
		grid-template-columns: minmax(0, 1fr) 300px;
		gap: 48px;
		align-items: start;
	}

	.body {
		max-width: var(--measure);
	}

	.body h3 {
		margin: 20px 0 6px;
	}

	.body h3:first-child {
		margin-top: 0;
	}

	.prose {
		margin: 0 0 8px;
		font-size: 15px;
		white-space: pre-line;
	}

	.prose.empty,
	.none {
		color: var(--muted);
		font-size: 14px;
	}

	.sign {
		margin: 18px 0 0;
		font-size: 13px;
		font-weight: 700;
		color: var(--ink-2);
	}

	.lede {
		margin: 0 0 14px;
		font-size: 15px;
		color: var(--ink-2);
	}

	/* Room for a paragraph before it grows with the text. */
	.prose-field {
		min-height: 7.5em;
	}

	.sign-fields {
		display: grid;
		grid-template-columns: minmax(0, 1fr) auto;
		gap: 0 12px;
	}

	.actions {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 8px 10px;
	}

	.hint {
		font-size: 13px;
		color: var(--muted);
	}

	/* Asked in the page, never in a browser dialog. */
	.ask {
		background: var(--paper);
		border: 2px solid var(--house);
		box-shadow: var(--shadow);
		padding: 14px 16px;
	}

	.ask p {
		margin: 0 0 10px;
		font-size: 14px;
		color: var(--ink-2);
	}

	.ask strong {
		color: var(--ink);
	}

	.discard {
		color: var(--warn-deep);
		border-color: var(--warn-deep);
	}

	.side h3 {
		display: flex;
		align-items: baseline;
		gap: 8px;
		margin: 0 0 10px;
		padding-top: 8px;
		border-top: 2px solid var(--ink);
		font-size: 13px;
		font-weight: 800;
		font-stretch: 100%;
	}

	.side h3 ~ h3 {
		margin-top: 26px;
	}

	.n {
		font-weight: 600;
		color: var(--muted);
	}

	.prompts,
	.points {
		list-style: none;
		margin: 0;
		padding: 0;
		display: grid;
		gap: 6px;
	}

	.prompts li {
		display: grid;
		grid-template-columns: 26px minmax(0, 1fr);
		gap: 8px;
		background: var(--paper);
		border-top: 3px solid var(--house);
		padding: 10px 12px 10px 10px;
		font-size: 14px;
	}

	.prompts li.done {
		border-top-color: var(--rule-strong);
	}

	.pn {
		font-size: 20px;
		font-weight: 900;
		font-stretch: 70%;
		line-height: 0.95;
		color: var(--house-deep);
		font-variant-numeric: tabular-nums;
	}

	.pt p {
		margin: 0;
	}

	.change {
		margin-top: 6px !important;
		color: var(--ink-2);
	}

	.change strong {
		color: var(--house-deep);
	}

	.by {
		display: block;
		margin-top: 6px;
		font-size: 12px;
		font-weight: 700;
		color: var(--muted);
	}

	.by a {
		color: inherit;
	}

	.by a:hover {
		color: var(--house-deep);
	}

	.more summary {
		margin-top: 8px;
		font-size: 13px;
		font-weight: 750;
		color: var(--house-deep);
		cursor: pointer;
	}

	.more .prompts {
		margin-top: 6px;
	}

	.points li {
		display: grid;
		grid-template-columns: auto minmax(0, 1fr);
		gap: 10px;
		padding: 6px 0;
		border-bottom: 1px solid var(--rule);
		font-size: 14px;
	}

	.id {
		font-size: 13px;
		font-weight: 800;
		color: var(--house-deep);
	}

	@media (max-width: 1000px) {
		.split {
			grid-template-columns: minmax(0, 1fr);
			gap: 28px;
		}
	}
</style>
