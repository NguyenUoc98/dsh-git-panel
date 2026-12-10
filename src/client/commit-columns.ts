/**
 * Column set of the wide commit row.
 *
 * The overview's history column is flexible, so it can be narrower than the five
 * columns want — a sidebar, a wide branch column or a narrow window is enough.
 * Two invariants keep the row inside its own box at any width:
 *  - every track that is not the subject's `1fr` has a `minmax(0, …)` min, so the
 *    graph and the date can give way instead of pushing the row past its right
 *    edge (`.gp-graph-cell` clips the graph to whatever it gets);
 *  - the graph track is additionally capped to a share of the row: shrinkable is
 *    not the same as fair, and a track sized before the subject's `1fr` takes its
 *    wish first and leaves the subject the remainder;
 *  - the column set follows the measured width, shedding the author (in the
 *    detail pane and the hover card), then the hash (also there). The graph, the
 *    subject and the date are always present.
 *
 * The thresholds are comfort levels, not fit checks: below one, the subject
 * would read as a sliver, so the next tier's dropped column buys it back.
 *
 * Pure: the caller passes the measured width, so the choice is unit-testable and
 * the component keeps no layout arithmetic. See ADR-0033.
 */

/** Width of the hash track (7 abbreviated chars in the mono face). */
export const COMMIT_HASH_W = 72
/** Width of the author track; the widest column that carries no unique data. */
export const COMMIT_AUTHOR_W = 120
/** Grid gap between tracks. */
export const COMMIT_GAP = 8
/** Row padding: 10px on each side. */
export const COMMIT_ROW_PAD = 20
/** Subject width the row wants before it drops a column instead. */
export const COMMIT_SUBJECT_COMFORT = 100

/**
 * Most of the row the graph track may take.
 *
 * A non-flexible track is sized before the subject's `1fr`, so `minmax(0, graphW)`
 * prevents overflow without preventing starvation: a page keeping 48 parallel
 * lanes wanted 672px of a 785px column and left the subject 21px — one clipped
 * ref chip and no message at all. The graph is clipped by design
 * (`.gp-graph-cell`), so when it cannot fit whole it gives way instead of the
 * subject.
 */
export const COMMIT_GRAPH_MAX_SHARE = 0.5

export interface CommitColumns {
  /** `grid-template-columns` for the row, with the graph at its widest. */
  readonly template: string
  readonly showHash: boolean
  readonly showAuthor: boolean
  /** Graph track this tier allows, after the share cap. */
  readonly graphTrackW: number
  /** The date track's measured width. */
  readonly timeW: number
}

/** Padding plus the gaps between `count` tracks. */
function chrome(count: number): number {
  return (count - 1) * COMMIT_GAP + COMMIT_ROW_PAD
}

/** `grid-template-columns` for one tier: graph, subject, the optional fixed
 * tracks, date. The subject is the only `1fr`, so it absorbs the remainder. */
function gridTemplate(graphTrackW: number, timeW: number, showHash: boolean, showAuthor: boolean): string {
  return [
    `minmax(0,${graphTrackW}px)`,
    'minmax(0,1fr)',
    ...(showHash ? [`${COMMIT_HASH_W}px`] : []),
    ...(showAuthor ? [`${COMMIT_AUTHOR_W}px`] : []),
    `${timeW}px`,
  ].join(' ')
}

/**
 * @param available - measured client width of the history list
 * @param graphW - width the commit graph wants (lanes × lane width)
 * @param timeW - measured width of the relative-time column (time-column.ts)
 */
export function commitColumns(available: number, graphW: number, timeW: number): CommitColumns {
  // `minmax(0, …)` on the graph: a repo whose first page keeps a dozen lanes
  // open may want more room than the column has. Shrinking it (and clipping the
  // SVG) is what lets the date stay inside the row.
  // An unmeasured list keeps the graph's own width: every tier degrades from it.
  const graphTrackW = available > 0
    ? Math.min(graphW, Math.floor(available * COMMIT_GRAPH_MAX_SHARE))
    : graphW
  const five = { graphTrackW, timeW, showHash: true, showAuthor: true }
  const four = { graphTrackW, timeW, showHash: true, showAuthor: false }
  const three = { graphTrackW, timeW, showHash: false, showAuthor: false }
  // A list that has not been measured yet (first paint, a hidden tab) keeps the
  // full set: every width degrades from it.
  if (!(available > 0)) return { ...five, template: gridTemplate(graphTrackW, timeW, true, true) }
  if (available >= graphW + COMMIT_SUBJECT_COMFORT + COMMIT_HASH_W + COMMIT_AUTHOR_W + timeW + chrome(5)) {
    return { ...five, template: gridTemplate(graphTrackW, timeW, true, true) }
  }
  if (available >= graphW + COMMIT_SUBJECT_COMFORT + COMMIT_HASH_W + timeW + chrome(4)) {
    return { ...four, template: gridTemplate(graphTrackW, timeW, true, false) }
  }
  return { ...three, template: gridTemplate(graphTrackW, timeW, false, false) }
}

/**
 * One row's grid: the tier's columns, but the graph track sized to this row's own
 * lanes, so the message starts beside its graph instead of at a column-wide left
 * edge. Only the subject moves — the hash, author and date tracks keep their
 * widths, so the right-hand columns stay aligned down the list.
 */
export function commitRowTemplate(columns: CommitColumns, rowGraphW: number): string {
  return gridTemplate(
    Math.max(0, Math.min(rowGraphW, columns.graphTrackW)),
    columns.timeW,
    columns.showHash,
    columns.showAuthor,
  )
}
