/** Removes undefined leaves without flattening Firestore Timestamp or Date values. */
export function removeUndefinedFields(value) {
  if (Array.isArray(value)) return value.map(removeUndefinedFields);
  if (value instanceof Date) return value;
  if (value && typeof value.toDate === 'function' && typeof value.toMillis === 'function') return value;
  if (value !== null && typeof value === 'object') {
    const clean = {};
    Object.keys(value).forEach((key) => {
      if (value[key] !== undefined) clean[key] = removeUndefinedFields(value[key]);
    });
    return clean;
  }
  return value;
}
