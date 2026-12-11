function timestampMillis(value) {
  if (typeof value === 'string') {
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) ? parsed : null;
  }

  if (value instanceof Date) {
    const parsed = value.getTime();
    return Number.isFinite(parsed) ? parsed : null;
  }

  if (value && typeof value.toMillis === 'function') {
    const parsed = value.toMillis();
    return Number.isFinite(parsed) ? parsed : null;
  }

  if (value && typeof value.toDate === 'function') {
    const date = value.toDate();
    const parsed = date instanceof Date ? date.getTime() : Number.NaN;
    return Number.isFinite(parsed) ? parsed : null;
  }

  return null;
}

/**
 * Sort orders by persisted creation time. Legacy documents use dataPedido as
 * a deterministic fallback because they predate criadoEm.
 */
export function sortOrdersNewestFirst(orders) {
  return [...orders].sort((left, right) => {
    const leftCreated = timestampMillis(left.criadoEm)
      ?? timestampMillis(`${left.dataPedido || ''}T00:00:00.000Z`)
      ?? Number.NEGATIVE_INFINITY;
    const rightCreated = timestampMillis(right.criadoEm)
      ?? timestampMillis(`${right.dataPedido || ''}T00:00:00.000Z`)
      ?? Number.NEGATIVE_INFINITY;

    if (leftCreated !== rightCreated) return rightCreated - leftCreated;
    return String(right.id || '').localeCompare(String(left.id || ''), 'en');
  });
}
