/** Repair only the identity field on an already UID-keyed authenticated profile. */
export async function syncAuthenticatedProfileId(uid, profile, updateProfile) {
  if (typeof uid !== 'string' || uid.length === 0) throw new TypeError('A Firebase UID is required.');
  if (!profile || typeof profile !== 'object' || Array.isArray(profile)) throw new TypeError('A user profile is required.');
  if (typeof updateProfile !== 'function') throw new TypeError('A profile update function is required.');
  if (profile.id === uid) return profile;

  await updateProfile({ id: uid });
  return { ...profile, id: uid };
}
