interface Vertex {
  x: number;
  y: number;
}

const fixed = (value: number) => Math.round(value * 100) / 100;
const polygon = (points: Vertex[]) =>
  `${points
    .map(
      (point, index) =>
        `${index ? "L" : "M"}${fixed(point.x)} ${fixed(point.y)}`
    )
    .join("")}Z`;

/**
 * A run of vertices as a filled band: each stretch is as wide as its first
 * vertex says, so widths step rather than taper, and turns are filled with a
 * wedge. Every piece winds the same way, so overlaps never cut a hole.
 */
export function ribbonPath(run: Vertex[], widths: number[]): string {
  const pieces: string[] = [];
  let previous: { nx: number; ny: number; half: number } | undefined;
  for (let index = 0; index < run.length - 1; index += 1) {
    const from = run[index]!;
    const to = run[index + 1]!;
    const length = Math.hypot(to.x - from.x, to.y - from.y);
    if (length === 0) continue;
    const nx = -(to.y - from.y) / length;
    const ny = (to.x - from.x) / length;
    const half = widths[index]! / 2;
    if (previous) {
      // The gap opens on the outside of the turn, away from the new direction.
      const turn = previous.nx * ny - previous.ny * nx;
      const side = turn > 0 ? -1 : 1;
      const wedge = [
        from,
        {
          x: from.x + side * previous.nx * previous.half,
          y: from.y + side * previous.ny * previous.half,
        },
        { x: from.x + side * nx * half, y: from.y + side * ny * half },
      ];
      const area =
        (wedge[1]!.x - wedge[0]!.x) * (wedge[2]!.y - wedge[0]!.y) -
        (wedge[2]!.x - wedge[0]!.x) * (wedge[1]!.y - wedge[0]!.y);
      if (area !== 0)
        pieces.push(
          polygon(area < 0 ? wedge : [wedge[0]!, wedge[2]!, wedge[1]!])
        );
    }
    pieces.push(
      polygon([
        { x: from.x + nx * half, y: from.y + ny * half },
        { x: to.x + nx * half, y: to.y + ny * half },
        { x: to.x - nx * half, y: to.y - ny * half },
        { x: from.x - nx * half, y: from.y - ny * half },
      ])
    );
    previous = { nx, ny, half };
  }
  return pieces.join("");
}
