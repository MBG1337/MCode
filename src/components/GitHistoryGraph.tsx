import { useMemo } from "react";
import { GitCommitHorizontal } from "lucide-react";
import type { GitCommitNode } from "../types/workspace";

interface GitHistoryGraphProps {
  commits: GitCommitNode[];
  selectedHash: string | null;
  onSelectCommit: (hash: string) => void;
}

interface GraphRowLayout {
  commit: GitCommitNode;
  lane: number;
  maxLanes: number;
  incomingLanes: number[];
  outgoingLanes: number[];
  parentTargetLanes: number[];
}

const LANE_COLORS = [
  "var(--accent)",
  "var(--sem-positive)",
  "#5b9bd5",
  "#a78bfa",
  "#e5484d",
];

function computeGraphLayout(commits: GitCommitNode[]): GraphRowLayout[] {
  let activeBranches: (string | null)[] = [];
  const rows: GraphRowLayout[] = [];

  for (const commit of commits) {
    const incomingLanes: number[] = [];
    activeBranches.forEach((h, i) => {
      if (h !== null) incomingLanes.push(i);
    });

    let lane = activeBranches.indexOf(commit.hash);
    if (lane === -1) {
      const free = activeBranches.indexOf(null);
      if (free !== -1) {
        lane = free;
      } else {
        lane = activeBranches.length;
        activeBranches.push(commit.hash);
      }
    }

    // Clear duplicate branch pointers converging on this commit
    for (let i = 0; i < activeBranches.length; i++) {
      if (i !== lane && activeBranches[i] === commit.hash) {
        activeBranches[i] = null;
      }
    }

    const parentTargetLanes: number[] = [];
    if (commit.parents.length === 0) {
      activeBranches[lane] = null;
    } else {
      const [firstParent, ...extraParents] = commit.parents;
      const existingFirst = activeBranches.indexOf(firstParent);
      if (existingFirst !== -1 && existingFirst !== lane) {
        activeBranches[lane] = null;
        parentTargetLanes.push(existingFirst);
      } else {
        activeBranches[lane] = firstParent;
        parentTargetLanes.push(lane);
      }

      for (const p of extraParents) {
        let pLane = activeBranches.indexOf(p);
        if (pLane === -1) {
          const emptySlot = activeBranches.indexOf(null);
          if (emptySlot !== -1) {
            pLane = emptySlot;
            activeBranches[emptySlot] = p;
          } else {
            pLane = activeBranches.length;
            activeBranches.push(p);
          }
        }
        parentTargetLanes.push(pLane);
      }
    }

    // Trim trailing empty lanes
    while (activeBranches.length > 0 && activeBranches[activeBranches.length - 1] === null) {
      activeBranches.pop();
    }

    const outgoingLanes: number[] = [];
    activeBranches.forEach((h, i) => {
      if (h !== null) outgoingLanes.push(i);
    });

    const maxLanes = Math.max(lane + 1, activeBranches.length, ...incomingLanes.map((l) => l + 1), 1);
    rows.push({
      commit,
      lane,
      maxLanes,
      incomingLanes,
      outgoingLanes,
      parentTargetLanes,
    });
  }

  return rows;
}

export function GitHistoryGraph({
  commits,
  selectedHash,
  onSelectCommit,
}: GitHistoryGraphProps) {
  const layout = useMemo(() => computeGraphLayout(commits), [commits]);

  if (commits.length === 0) {
    return (
      <div className="py-4 text-[12px]" style={{ color: "var(--text-muted)" }}>
        No commits in repository
      </div>
    );
  }

  const laneSpacing = 12;
  const rowHeight = 40;

  return (
    <div className="space-y-0">
      {layout.map((row) => {
        const { commit, lane, incomingLanes, outgoingLanes, parentTargetLanes } = row;
        const svgWidth = Math.max(24, (Math.min(row.maxLanes, 5) + 1) * laneSpacing);
        const cx = 8 + Math.min(lane, 4) * laneSpacing;
        const cy = rowHeight / 2;
        const active = selectedHash === commit.hash;
        const color = LANE_COLORS[lane % LANE_COLORS.length];

        return (
          <button
            key={commit.hash}
            type="button"
            onClick={() => onSelectCommit(commit.hash)}
            className="w-full flex items-center gap-2 pr-2 text-left rounded-md transition-colors cursor-pointer hover:bg-white/5"
            style={{
              height: rowHeight,
              background: active ? "var(--surface-elevated)" : "transparent",
            }}
          >
            {/* SVG Commit Graph Rail */}
            <svg
              width={svgWidth}
              height={rowHeight}
              className="shrink-0"
              aria-hidden="true"
            >
              {incomingLanes.map((l) => {
                const lx = 8 + Math.min(l, 4) * laneSpacing;
                return (
                  <line
                    key={`in-${l}`}
                    x1={lx}
                    y1={0}
                    x2={lx}
                    y2={cy}
                    stroke={LANE_COLORS[l % LANE_COLORS.length]}
                    strokeWidth="1.5"
                    strokeOpacity="0.65"
                  />
                );
              })}

              {outgoingLanes.map((l) => {
                const lx = 8 + Math.min(l, 4) * laneSpacing;
                return (
                  <line
                    key={`out-${l}`}
                    x1={lx}
                    y1={cy}
                    x2={lx}
                    y2={rowHeight}
                    stroke={LANE_COLORS[l % LANE_COLORS.length]}
                    strokeWidth="1.5"
                    strokeOpacity="0.65"
                  />
                );
              })}

              {parentTargetLanes.map((targetLane, idx) => {
                if (targetLane === lane) return null;
                const tx = 8 + Math.min(targetLane, 4) * laneSpacing;
                const pColor = LANE_COLORS[targetLane % LANE_COLORS.length];
                return (
                  <path
                    key={`branch-${idx}-${targetLane}`}
                    d={`M ${cx} ${cy} C ${cx} ${cy + 10}, ${tx} ${cy + 10}, ${tx} ${rowHeight}`}
                    fill="none"
                    stroke={pColor}
                    strokeWidth="1.5"
                    strokeOpacity="0.7"
                  />
                );
              })}

              <circle
                cx={cx}
                cy={cy}
                r={active ? 4 : 3}
                fill={active ? color : "var(--surface-sidebar)"}
                stroke={color}
                strokeWidth="1.75"
              />
            </svg>

            {/* Commit Text & Ref Badges */}
            <div className="min-w-0 flex-1 py-1">
              <div className="flex items-center gap-1 min-w-0">
                <span className="truncate text-[12px] font-medium" style={{ color: "var(--text-primary)" }}>
                  {commit.subject}
                </span>
                {commit.refs.slice(0, 2).map((refName) => (
                  <span
                    key={refName}
                    className="px-1 rounded text-[10px] leading-4 mono-font shrink-0 border"
                    style={{
                      borderColor: refName.includes("HEAD")
                        ? "var(--accent-border)"
                        : "var(--glass-border)",
                      color: refName.includes("HEAD") ? "var(--accent)" : "var(--text-muted)",
                    }}
                  >
                    {refName.replace("HEAD -> ", "")}
                  </span>
                ))}
              </div>

              <div className="flex items-center justify-between gap-2 text-[11px] tabular-nums" style={{ color: "var(--text-muted)" }}>
                <span className="truncate flex items-center gap-1">
                  <GitCommitHorizontal className="w-3 h-3 shrink-0" strokeWidth={1.5} />
                  <span className="mono-font">{commit.shortHash}</span>
                  <span className="truncate">{commit.author}</span>
                </span>
                <span className="shrink-0">{commit.relativeTime}</span>
              </div>
            </div>
          </button>
        );
      })}
    </div>
  );
}
