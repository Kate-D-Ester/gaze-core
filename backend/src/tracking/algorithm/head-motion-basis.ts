const MAX_JACOBI_STEPS = 100;
const MIN_RELATIVE_VARIANCE = 0.01;

/**
 * Principal directions of centered, standardized head observations. A nearly
 * collinear yaw/translation path identifies one movement, not two independent
 * compensation slopes. Jacobi rotations suffice for this at-most-six-axis fit.
 */
export function identifiableHeadMotionBasis(rows: number[][]): number[][] {
  const dimension = rows[0]?.length ?? 0;
  if (
    dimension === 0 ||
    dimension > 6 ||
    rows.length < 2 ||
    rows.some((row) => row.length !== dimension || !row.every(Number.isFinite))
  ) {
    return [];
  }
  const covariance = Array.from({ length: dimension }, () =>
    Array<number>(dimension).fill(0),
  );
  const vectors = Array.from({ length: dimension }, (_, row) =>
    Array.from({ length: dimension }, (_, column): number =>
      row === column ? 1 : 0,
    ),
  );
  for (const row of rows) {
    for (let left = 0; left < dimension; left++) {
      for (let right = 0; right < dimension; right++) {
        covariance[left]![right] += (row[left]! * row[right]!) / rows.length;
      }
    }
  }
  for (let step = 0; step < MAX_JACOBI_STEPS; step++) {
    let left = 0;
    let right = 0;
    let largest = 0;
    for (let row = 0; row < dimension; row++) {
      for (let column = row + 1; column < dimension; column++) {
        const magnitude = Math.abs(covariance[row]![column]!);
        if (magnitude > largest) {
          largest = magnitude;
          left = row;
          right = column;
        }
      }
    }
    if (largest < 1e-10) {
      break;
    }
    const a = covariance[left]![left]!;
    const b = covariance[left]![right]!;
    const d = covariance[right]![right]!;
    const angle = 0.5 * Math.atan2(2 * b, d - a);
    const cosine = Math.cos(angle);
    const sine = Math.sin(angle);
    covariance[left]![left] =
      cosine ** 2 * a - 2 * sine * cosine * b + sine ** 2 * d;
    covariance[right]![right] =
      sine ** 2 * a + 2 * sine * cosine * b + cosine ** 2 * d;
    covariance[left]![right] = 0;
    covariance[right]![left] = 0;
    for (let row = 0; row < dimension; row++) {
      if (row !== left && row !== right) {
        const first = covariance[row]![left]!;
        const second = covariance[row]![right]!;
        covariance[row]![left] = covariance[left]![row] =
          cosine * first - sine * second;
        covariance[row]![right] = covariance[right]![row] =
          sine * first + cosine * second;
      }
      const first = vectors[row]![left]!;
      const second = vectors[row]![right]!;
      vectors[row]![left] = cosine * first - sine * second;
      vectors[row]![right] = sine * first + cosine * second;
    }
  }
  const variances = covariance.map((row, index) => row[index]!);
  const cutoff = Math.max(1e-6, MIN_RELATIVE_VARIANCE * Math.max(...variances));
  return variances
    .map((variance, column) => ({ variance, column }))
    .filter(({ variance }) => variance >= cutoff)
    .sort((left, right) => right.variance - left.variance)
    .map(({ column }) => vectors.map((row) => row[column]!));
}
