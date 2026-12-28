/** Whether a card dropped on a Bases board is one of the entries that board shows. */
export function showsEntry(groups: { entries: { file: { path: string } }[] }[], path: string): boolean {
	return groups.some((group) => group.entries.some((entry) => entry.file.path === path));
}
