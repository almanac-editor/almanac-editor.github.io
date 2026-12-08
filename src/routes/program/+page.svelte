<script lang="ts">
	// The Program: one class's unit as taught, for the school's records
	// (programDocument.ts). The unit's overview, a row per lesson with its
	// Register, syllabus traceability, references and the unit evaluation, on
	// landscape A4 in the house format the notification page prints. "Save as
	// PDF" prints the page, and the print styles keep only the sheet. Reads the
	// unit, its plans, that class's records for the unit and its evaluation.
	import { page } from '$app/state';
	import Failure from '#lib/components/Failure.svelte';
	import Icon from '#lib/components/Icon.svelte';
	import PageHead from '#lib/components/PageHead.svelte';
	import { formatDate } from '#lib/domain/deliveries.ts';
	import { subjectOf } from '#lib/domain/layout.ts';
	import { parseInline, type Inline } from '#lib/domain/markdown.ts';
	import { entryTakes, lessonRefs } from '#lib/domain/offerings.ts';
	import { join } from '#lib/domain/paths.ts';
	import { programDocument, type Gap, type TraceRow } from '#lib/domain/programDocument.ts';
	import { tasksForOffering } from '#lib/domain/tasks.ts';
	import type { Lesson, RegistryEntry } from '#lib/domain/types.ts';
	import { className, titleCase } from '#lib/house.ts';
	import { links } from '#lib/links.ts';
	import { session } from '#lib/session.svelte.ts';

	const u = $derived(page.url.searchParams.get('u') ?? '');
	const o = $derived(page.url.searchParams.get('o') ?? '');
	const t = $derived(page.url.searchParams.get('t'));

	const load = $derived.by(() => {
		const data = session.data;
		void session.revision;
		if (!data || !u || !o) return null;
		// The params go in as arguments: a $derived tracks only what it reads before the
		// first await, so reading them later would keep the old lessons when only the term changes.
		return (async (o, t) => {
			const [unit, offerings] = await Promise.all([data.unit(u), data.offerings()]);
			const offering = offerings.find(([path]) => path === o)?.[1];
			if (!offering) throw new Error(`${o} is not a class in these files.`);
			const refs = lessonRefs(u, unit, offering, t);
			const [held, calendars, evaluation, outcomes, linked, logo] = await Promise.all([
				data.unitDeliveries(o, u),
				data.calendars(),
				data.unitEvaluation(o, u),
				data.outcomesFor(u).catch(() => null),
				data.linkedUnits(u, unit),
				data.logo()
			]);
			// Every listed plan, and any plan taught in place of one, as it stands.
			const plans = new Map<string, Lesson | null>(
				await Promise.all(
					[...new Set([...refs, ...held.map((h) => h.ref)])].map(
						async (ref) =>
							[
								ref,
								await data
									.lesson(join(u, ref))
									.then((l) => l.doc)
									.catch(() => null)
							] as const
					)
				)
			);
			const registry: RegistryEntry[] = [
				...(unit.syllabus_registry ?? []),
				...linked.flatMap(({ unit: other }) => other.syllabus_registry ?? [])
			];
			// A term picks out one cohort only where the class takes the unit in
			// more than one, as on the coverage page.
			const split = (offering.units ?? []).filter((e) => entryTakes(offering, e, u)).length > 1;
			const term =
				t ?? (offering.units ?? []).find((e) => entryTakes(offering, e, u))?.term ?? null;
			return {
				offering,
				logo,
				program: programDocument({
					unit,
					offering,
					className: className(offering),
					subject: titleCase(subjectOf(u)),
					term,
					termFilter: split ? t : null,
					refs,
					plans,
					held,
					calendars: [...calendars.values()].map((c) => c.doc),
					registry,
					tasks: tasksForOffering(unit, offering.id, t),
					outcomes: outcomes?.doc.outcomes ?? [],
					evaluation: evaluation?.doc ?? null
				})
			};
		})(o, t);
	});

	// The browser names the PDF after the page's title, as the school's own
	// files were named: "2030 Year 7 A - Term 1 - Sorting socks".
	$effect(() => {
		const was = document.title;
		let live = true;
		load
			?.then(({ program: p }) => {
				if (live) {
					document.title = [`${p.year} ${p.className}`, p.term, p.unit].filter(Boolean).join(' - ');
				}
			})
			.catch(() => {});
		return () => {
			live = false;
			document.title = was;
		};
	});

	const STATUS = { open: 'Open', applied: 'Applied', declined: 'Declined' } as const;

	/** Traceability rows by phase, in registry order. */
	function byPhase(rows: TraceRow[]): { phase: string; rows: TraceRow[] }[] {
		const groups: { phase: string; rows: TraceRow[] }[] = [];
		for (const row of rows) {
			const last = groups.at(-1);
			if (last && last.phase === row.phase) last.rows.push(row);
			else groups.push({ phase: row.phase, rows: [row] });
		}
		return groups;
	}

	/** The gaps in a line: "4 of 5 lessons not marked taught · no unit evaluation." */
	function gapSummary(gaps: Gap[], lessons: number): string {
		const count = (kind: Gap['kind']) => gaps.filter((g) => g.kind === kind).length;
		const notTaught = count('not-taught');
		const empty = count('empty-heading');
		const noPlan = count('no-plan');
		const parts = [
			notTaught
				? `${notTaught} of ${lessons} lesson${lessons === 1 ? '' : 's'} not marked taught`
				: '',
			count('no-evaluation') ? 'no unit evaluation' : '',
			empty ? `${empty} evaluation heading${empty === 1 ? '' : 's'} empty` : '',
			noPlan ? `${noPlan} lesson${noPlan === 1 ? '' : 's'} without a plan` : ''
		].filter(Boolean);
		const line = parts.join(' · ');
		return `${line.charAt(0).toUpperCase()}${line.slice(1)}.`;
	}

	const mins = (n: number) => `${n} min`;
</script>

<!-- Inline marks as they print: bold, italic, code; a link as its text. -->
{#snippet marks(
	nodes: Inline[]
)}{#each nodes as node, i (i)}{#if node.kind === 'text'}{node.text}{:else if node.kind === 'code'}<code
				>{node.text}</code
			>{:else if node.kind === 'strong'}<strong>{@render marks(node.children)}</strong
			>{:else if node.kind === 'em'}<em>{@render marks(node.children)}</em>{:else}{@render marks(
				node.children
			)}{/if}{/each}{/snippet}

{#snippet md(text: string)}{@render marks(parseInline(text))}{/snippet}

{#snippet list(items: string[])}
	{#each items as item, i (i)}
		<p class="ln item"><span class="mark">●</span><span>{@render md(item)}</span></p>
	{/each}
{/snippet}

{#if !u || !o}
	<PageHead title="No class and unit given" />
	<div class="page">
		<div class="msg warn"><div>Open the Program from a class’s unit page.</div></div>
	</div>
{:else if load}
	{#await load}
		<PageHead title={null} />
		<div class="page"><div class="loading"><span></span><span></span><span></span></div></div>
	{:then { offering, logo, program: p }}
		<PageHead
			crumbs={[
				{ href: links.home(), label: className(offering) },
				{ href: links.unit(u, o, t), label: p.unit }
			]}
			title="Program"
			lede={`${p.unit} for ${className(offering)}: the lessons, the register and the unit evaluation.`}
		>
			{#snippet actions()}
				<button class="btn" onclick={() => print()}>
					<Icon name="file" size={16} /> Save as PDF
				</button>
				<a class="btn" href={links.coverage(u, o, t)}>
					<Icon name="pencil" size={16} /> Unit evaluation
				</a>
			{/snippet}
		</PageHead>

		<div class="page">
			<div class="notes no-print">
				<p>
					In the print dialog, choose <b>Save as PDF</b> as the destination. Change wording in the lessons,
					their records or the unit evaluation, then save the PDF again.
				</p>
				{#if !logo}
					<p>
						Put a logo at <code>assets/logo.png</code> (or <code>.jpg</code>, <code>.svg</code>) to
						show it top left on every page.
					</p>
				{/if}
			</div>

			{#if p.gaps.length}
				<!-- What is still to come, folded: a Program printed before teaching is
				     a fair hard copy, so this informs and never stands in the way. -->
				<div class="msg note gaps no-print">
					<details>
						<summary>
							<span>{gapSummary(p.gaps, p.lessons.length)}</span>
							<Icon name="down" size={16} />
						</summary>
						<ul>
							{#each p.gaps as gap, i (i)}
								<li>
									{#if gap.ref}
										<a href={links.lesson(u, gap.ref, o, t)}>{gap.text}</a>
									{:else}
										<a href={links.coverage(u, o, t)}>{gap.text}</a>
									{/if}
								</li>
							{/each}
						</ul>
					</details>
				</div>
			{/if}

			<div class="preview">
				<div class="sheet">
					<table class="page-table">
						<colgroup><col class="label-col" /><col /></colgroup>
						<thead>
							<tr>
								<td colspan="2">
									<div class="letterhead">
										<span class="logo"
											>{#if logo}<img src={logo} alt="" />{/if}</span
										>
										<b
											>{[p.subject, `${p.year} ${p.className}`, p.term]
												.filter(Boolean)
												.join(' · ')}</b
										>
									</div>
								</td>
							</tr>
						</thead>
						<tfoot>
							<tr><td colspan="2" class="foot"></td></tr>
						</tfoot>
						<tbody>
							<tr>
								<td colspan="2" class="title"><h2>Program: <b>{p.unit}</b></h2></td>
							</tr>

							<!-- The overview, as the planner's Word document set it out: three tables,
							     each heading over its cell, every heading printed though its cell is empty. -->
							<tr>
								<td colspan="2" class="overview">
									<table class="grid head">
										<colgroup><col class="w-78" /><col /></colgroup>
										<thead>
											<tr><th scope="col">Summary</th><th scope="col">Duration</th></tr>
										</thead>
										<tbody>
											<tr>
												<td
													>{#if p.summary}{@render md(p.summary)}{/if}</td
												>
												<td>{p.duration}</td>
											</tr>
										</tbody>
									</table>
									<table class="grid head">
										<colgroup><col class="w-30" /><col class="w-40" /><col /></colgroup>
										<thead>
											<tr>
												<th scope="col">Outcomes</th>
												<th scope="col">Unit overview: big ideas and key concepts</th>
												<th scope="col">Assessment overview</th>
											</tr>
										</thead>
										<tbody>
											<tr>
												<td>
													{#each p.outcomes as outcome (outcome.id)}
														<p class="ln">
															<b>{outcome.id}</b>{outcome.text ? ` ${outcome.text}` : ''}
														</p>
													{/each}
												</td>
												<td>
													{#each p.overview as para, i (i)}<p class="ln para">
															{@render md(para)}
														</p>{/each}
												</td>
												<td>
													{#each p.assessments as task, i (i)}
														{#if task.type}<p class="ln label">{task.type}</p>{/if}
														<p class="ln">
															<b>{task.title}</b>{task.weight !== null ? `, ${task.weight}%` : ''}
														</p>
														{#if task.description}<p class="ln">
																{@render md(task.description)}
															</p>{/if}
													{/each}
												</td>
											</tr>
										</tbody>
									</table>
									<table class="grid head">
										<colgroup><col class="w-50" /><col /></colgroup>
										<thead>
											<tr>
												<th scope="col">Overarching questions</th>
												<th scope="col">Adjustments and extensions</th>
											</tr>
										</thead>
										<tbody>
											<tr>
												<td>{@render list(p.questions)}</td>
												<td>
													{#each p.adjustments as adj (adj.label)}
														<p class="ln"><b>{adj.label}:</b> {@render md(adj.text)}</p>
													{/each}
												</td>
											</tr>
										</tbody>
									</table>
								</td>
							</tr>

							<!-- The lessons, a row each: the plan as taught, and its Register. -->
							<tr>
								<td colspan="2" class="block">
									<h3>Lessons</h3>
									<table class="grid lessons">
										<colgroup>
											<col class="c-syl" /><col class="c-act" /><col class="c-ev" /><col
												class="c-reg"
											/>
										</colgroup>
										<thead>
											<tr>
												<th scope="col">Syllabus</th>
												<th scope="col">Learning activities</th>
												<th scope="col">Evidence of learning</th>
												<th scope="col">Register and feedback</th>
											</tr>
										</thead>
										<!-- A lesson a group of its own: its row, then its resources across
										     the three columns beside the Syllabus cell, kept together. -->
										{#each p.lessons as lesson (lesson.ref)}
											{@const extras = lesson.resources.length > 0 || lesson.citations.length > 0}
											<tbody class="lesson">
												<tr>
													<td rowspan={extras ? 2 : 1}>
														<p class="ln lesson-h">
															<b
																>{#if lesson.number}{`${lesson.number} `}{/if}{lesson.title}</b
															>
														</p>
														{#if lesson.extra}<p class="ln aside">
																Taught in place of a listed lesson
															</p>{/if}
														{#if lesson.description}<p class="ln">
																{@render md(lesson.description)}
															</p>{/if}
														{#if lesson.dotPoints.length}
															<p class="ln label">Syllabus</p>
															{@render list(lesson.dotPoints.map((d) => d.text ?? d.id))}
														{/if}
													</td>
													<td>
														{#if lesson.intentions.length}
															<p class="ln label">Learning intentions</p>
															{@render list(lesson.intentions)}
														{/if}
														{#if lesson.criteria.length}
															<p class="ln label">Success criteria</p>
															{@render list(lesson.criteria)}
														{/if}
														{#if lesson.steps.length}
															<p class="ln label">Activities</p>
															{#each lesson.steps as step, s (s)}
																<p class="ln step">
																	<span>{@render md(step.label)}</span><span class="min"
																		>{mins(step.minutes)}</span
																	>
																</p>
															{/each}
														{/if}
													</td>
													<td>
														{#if lesson.formative}<p class="ln label">Formative</p>{/if}
														{#if lesson.formative || lesson.evidence.length}
															{#if lesson.formative}<p class="ln">
																	{@render md(lesson.formative)}
																</p>{/if}
															{#if lesson.evidence.length}<p class="ln label">Evidence</p>{/if}
															{@render list(lesson.evidence)}
														{/if}
													</td>
													<td>
														{#each lesson.register as entry, r (r)}
															<p class="ln">
																<b>{entry.taught ? formatDate(entry.taught) : 'Taught, no date'}</b
																>{#if entry.by}{` · ${entry.by}`}{/if}
															</p>
															{#if entry.deviations}
																<p class="ln">Changed: {@render md(entry.deviations)}</p>
															{/if}
														{/each}
														{#if lesson.feedback.length}
															<p class="ln label">Feedback</p>
															{#each lesson.feedback as item, f (f)}
																<p class="ln item">
																	<span class="mark">●</span>
																	<span
																		>{@render md(item.issue)}{#if item.change}{@render md(
																				` → ${item.change}`
																			)}{/if}
																		<span class="aside">({STATUS[item.status]})</span></span
																	>
																</p>
															{/each}
														{/if}
													</td>
												</tr>
												{#if extras}
													<tr class="res">
														<td colspan="3">
															{#if lesson.resources.length}
																<p class="ln label">Resources</p>
																<ul class="res-list">
																	{#each lesson.resources as resource, i (i)}<li>
																			{@render md(resource)}
																		</li>{/each}
																</ul>
															{/if}
															{#if lesson.citations.length}
																<p class="ln cites">
																	<span class="label">References</span>
																	{lesson.citations.map((n) => `[${n}]`).join(' ')}
																</p>
															{/if}
														</td>
													</tr>
												{/if}
											</tbody>
										{/each}
									</table>
								</td>
							</tr>

							<!-- Each of the unit's dot points, and the lessons that reached it as taught. -->
							{#if p.trace.length}
								<tr>
									<td colspan="2" class="block">
										<h3>Syllabus traceability</h3>
										<table class="grid trace">
											<colgroup><col class="c-point" /><col /><col class="c-taught" /></colgroup>
											<thead>
												<tr>
													<th scope="col">Syllabus dot point</th>
													<th scope="col">Lessons</th>
													<th scope="col">Taught</th>
												</tr>
											</thead>
											<tbody>
												{#each byPhase(p.trace) as group, g (g)}
													{#if group.phase}
														<tr class="phase"
															><th colspan="3" scope="colgroup">{group.phase}</th></tr
														>
													{/if}
													{#each group.rows as row (row.id)}
														<tr>
															<td>{row.text}</td>
															<td>
																{#each row.lessons as lesson, l (l)}
																	<p class="ln">
																		{[lesson.number, lesson.title].filter(Boolean).join(' ')}
																		<span class="aside">({lesson.coverage.toLowerCase()})</span>
																	</p>
																{/each}
																{#each row.tasks as title, l (l)}<p class="ln">{title}</p>{/each}
																{#if !row.lessons.length && !row.tasks.length}
																	<span class="aside">No lesson</span>
																{/if}
															</td>
															<td>{row.taught ? 'Taught' : 'Not taught'}</td>
														</tr>
													{/each}
												{/each}
											</tbody>
										</table>
									</td>
								</tr>
							{/if}

							<!-- The unit evaluation: three headings of prose, then who wrote it. -->
							<tr>
								<td colspan="2" class="block eval-h"><h3>Unit evaluation</h3></td>
							</tr>
							<!-- Unwritten, its headings print empty, to write on a hard copy. -->
							{#each p.evaluation.headings as heading (heading.key)}
								<tr class="row">
									<th scope="row">{heading.label}</th>
									<td class:blank={!heading.paragraphs.length}>
										{#each heading.paragraphs as para, i (i)}<p class="ln para">{para}</p>{/each}
									</td>
								</tr>
							{/each}
							<tr>
								<td colspan="2" class="sign">
									{[
										`Evaluation by ${p.evaluation.by ?? ''}`.trim(),
										p.evaluation.date && formatDate(p.evaluation.date)
									]
										.filter(Boolean)
										.join(', ')}
								</td>
							</tr>

							<!-- References, last: the unit's and its lessons', each once; a lesson cites their numbers. -->
							{#if p.references.length}
								<tr>
									<td colspan="2" class="block">
										<h3>References</h3>
										{#each p.references as ref (ref.number)}<p class="ln ref">
												<span class="num">[{ref.number}]</span><span
													>{@render md(ref.citation)}</span
												>
											</p>{/each}
									</td>
								</tr>
							{/if}
						</tbody>
					</table>
				</div>
			</div>
		</div>
	{:catch error}
		<PageHead title="Could not open this Program" />
		<div class="page"><Failure {error} /></div>
	{/await}
{/if}

<style>
	/* The sheet: landscape A4 in the house format the notification page uses,
	   whatever the app's theme: Arial, a shaded label column, 808080 hairlines,
	   1.5cm side margins. The lesson table runs smaller, at 9pt, to fit four
	   columns across. */

	.notes {
		max-width: 29.7cm;
		margin: 0 auto 16px;
		color: var(--muted);
		font-size: 14px;
	}

	.notes p + p {
		margin-top: 6px;
	}

	.gaps {
		max-width: 29.7cm;
		margin: 0 auto 16px;
	}

	.gaps summary {
		display: flex;
		gap: 8px;
		align-items: flex-start;
		cursor: pointer;
		list-style: none;
	}

	.gaps summary::-webkit-details-marker {
		display: none;
	}

	.gaps summary :global(svg) {
		flex: none;
		margin-top: 2px;
		transition: transform 180ms var(--ease);
	}

	.gaps details[open] summary :global(svg) {
		transform: rotate(180deg);
	}

	.gaps ul {
		margin: 8px 0 6px;
		padding-left: 20px;
	}

	.preview {
		overflow-x: auto;
		padding-bottom: 8px;
	}

	.sheet {
		box-sizing: border-box;
		width: 29.7cm;
		min-height: 21cm;
		margin: 0 auto;
		padding: 0 1.5cm;
		background: #fff;
		color: #000;
		box-shadow:
			0 1px 2px rgb(0 0 0 / 0.12),
			0 6px 24px rgb(0 0 0 / 0.1);
		font-family: Arial, 'Liberation Sans', Arimo, Helvetica, sans-serif;
		font-size: 10.5pt;
		line-height: 1.25;
		print-color-adjust: exact;
		-webkit-print-color-adjust: exact;
	}

	.page-table {
		width: 26.7cm;
		table-layout: fixed;
		border-collapse: separate;
		border-spacing: 0 2pt;
	}

	.page-table > thead td {
		padding: 0.8cm 0 0.25cm;
	}

	.letterhead {
		display: grid;
		grid-template-columns: 6cm 1fr;
		align-items: end;
	}

	.logo {
		align-self: center;
	}

	.logo img {
		display: block;
		width: 4.5cm;
		height: auto;
	}

	.letterhead b {
		text-align: right;
		font-size: 13pt;
	}

	.foot {
		height: 1.2cm;
		padding: 0;
	}

	.title {
		padding: 0 0 8pt;
	}

	.title h2 {
		margin: 0;
		font-size: 16pt;
		font-weight: 400;
	}

	.label-col {
		width: 4.2cm;
	}

	.row > th,
	.row > td {
		padding: 3pt 6pt;
		border: 0.5pt solid #808080;
		vertical-align: top;
		text-align: left;
	}

	.row > th {
		border-right: 0;
		background: #d9d9d9;
		font-weight: 700;
	}

	.row {
		break-inside: avoid;
	}

	.block {
		padding: 10pt 0 0;
	}

	.block h3 {
		margin: 0 0 4pt;
		font-size: 12pt;
		break-after: avoid;
	}

	.ln {
		margin: 0;
	}

	.ln + .ln {
		margin-top: 2pt;
	}

	.ln.para + .ln.para {
		margin-top: 5pt;
	}

	.ln.label {
		margin-top: 5pt;
		font-weight: 700;
		font-size: 8.5pt;
		text-transform: uppercase;
		letter-spacing: 0.02em;
		color: #404040;
	}

	.ln.label:first-child {
		margin-top: 0;
	}

	.ln.item {
		display: grid;
		grid-template-columns: 0.4cm 1fr;
	}

	.mark {
		font-size: 0.7em;
		line-height: 1.8;
	}

	/* A run sheet step: its label, its minutes at the right. */
	.ln.step {
		display: grid;
		grid-template-columns: 1fr auto;
		gap: 0 6pt;
	}

	.min {
		color: #404040;
		font-variant-numeric: tabular-nums;
	}

	.aside {
		color: #404040;
	}

	/* Numbered, the number hanging so the citations line up. */
	.ln.ref {
		display: grid;
		grid-template-columns: 0.9cm 1fr;
	}

	.ln.ref {
		break-inside: avoid;
	}

	.ln.ref + .ln.ref {
		margin-top: 3pt;
	}

	/* The lesson and traceability tables: a shaded head row that repeats on
	   every page a table runs onto, and rows kept whole where they fit. */
	.grid {
		width: 100%;
		table-layout: fixed;
		border-collapse: collapse;
	}

	.grid.lessons {
		font-size: 9pt;
	}

	.grid th,
	.grid td {
		padding: 3pt 5pt;
		border: 0.5pt solid #808080;
		vertical-align: top;
		text-align: left;
	}

	.grid thead {
		display: table-header-group;
	}

	.grid thead th {
		background: #d9d9d9;
	}

	.grid tbody tr,
	.lessons tbody.lesson {
		break-inside: avoid;
	}

	/* A double line between lessons, so a lesson's resources read as its own. */
	.lessons tbody.lesson + tbody.lesson > tr:first-child > td {
		border-top: 2.5pt double #404040;
	}

	/* Resources across three columns, under the lesson they belong to. */
	.res > td {
		padding-top: 2pt;
		padding-bottom: 3pt;
	}

	.res-list {
		margin: 1pt 0 0;
		padding: 0 0 0 0.4cm;
		columns: 3;
		column-gap: 0.6cm;
	}

	.res-list li {
		break-inside: avoid;
		margin-bottom: 1pt;
	}

	.cites {
		margin-top: 3pt;
	}

	.cites .label {
		margin-right: 4pt;
		font-weight: 700;
		font-size: 8.5pt;
		text-transform: uppercase;
		letter-spacing: 0.02em;
		color: #404040;
	}

	.grid .phase th {
		background: #f2f2f2;
	}

	.c-syl {
		width: 25%;
	}

	.c-act {
		width: 32%;
	}

	.c-ev {
		width: 20%;
	}

	.c-reg {
		width: 23%;
	}

	.c-point {
		width: 50%;
	}

	.c-taught {
		width: 12%;
	}

	/* The overview's three tables, a little apart. */
	.overview {
		padding: 0;
	}

	.grid.head + .grid.head {
		margin-top: 6pt;
	}

	.grid.head tbody tr {
		break-inside: auto;
	}

	.w-78 {
		width: 78%;
	}

	.w-30 {
		width: 30%;
	}

	.w-40 {
		width: 40%;
	}

	.w-50 {
		width: 50%;
	}

	.eval-h {
		break-after: avoid;
	}

	/* Room to write by hand on a hard copy. */
	.row > td.blank {
		height: 2.5cm;
	}

	.sign {
		padding: 4pt 0 0;
		font-style: italic;
	}

	code {
		font-family: Consolas, 'Courier New', monospace;
	}

	@page {
		size: A4 landscape;
		margin: 0;
	}

	@media print {
		:global(.topbar),
		:global(.rail),
		:global(.scrim),
		:global(header.head),
		.no-print {
			display: none !important;
		}

		:global(.app) {
			display: block;
			min-height: 0;
		}

		:global(main),
		:global(.page) {
			padding: 0 !important;
			margin: 0 !important;
			max-width: none !important;
		}

		:global(html),
		:global(body) {
			background: #fff !important;
		}

		.preview {
			overflow: visible;
			padding: 0;
		}

		.sheet {
			width: auto;
			min-height: 0;
			margin: 0;
			box-shadow: none;
		}
	}
</style>
