/** Text typed into a search box, made safe to match literally: "+91" and "(" are not patterns. */
export const escapeRegex = (value) => String(value ?? '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
