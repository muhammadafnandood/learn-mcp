import { z } from "zod";

export const NoteCategorySchema = z.enum(["follow_up", "pricing", "order", "general"]);
export type NoteCategory = z.infer<typeof NoteCategorySchema>;

export const NoteSummarySchema = z.object({
	id: z.string(),
	title: z.string(),
	category: NoteCategorySchema,
	customer: z.string().nullable(),
	createdAt: z.string(),
});
export type NoteSummary = z.infer<typeof NoteSummarySchema>;

export const NoteSchema = NoteSummarySchema.extend({
	body: z.string(),
	updatedAt: z.string(),
	orgId: z.string(),
	userId: z.string(),
});
export type Note = z.infer<typeof NoteSchema>;

export interface NoteScope {
	orgId: string;
	userId: string;
}

function userNotesPrefix(scope: NoteScope): string {
	return `org:${scope.orgId}:user:${scope.userId}:note:`;
}

export function noteKey(scope: NoteScope, id: string): string {
	return `${userNotesPrefix(scope)}${id}`;
}

function toSummary(note: Note): NoteSummary {
	return {
		id: note.id,
		title: note.title,
		category: note.category,
		customer: note.customer,
		createdAt: note.createdAt,
	};
}

export async function listNotes(
	kv: KVNamespace,
	scope: NoteScope,
	options: { category?: NoteCategory; limit: number; cursor?: string },
): Promise<{ notes: NoteSummary[]; hasMore: boolean; nextCursor: string | null }> {
	const page = await kv.list({
		prefix: userNotesPrefix(scope),
		limit: options.limit,
		cursor: options.cursor,
	});

	const loaded = await Promise.all(page.keys.map((entry) => kv.get<Note>(entry.name, "json")));

	const summaries: NoteSummary[] = [];
	for (const note of loaded) {
		if (!note) continue;
		if (note.orgId !== scope.orgId || note.userId !== scope.userId) continue;
		if (options.category && note.category !== options.category) {
			continue;
		}
		summaries.push(toSummary(note));
	}

	summaries.sort((a, b) => b.createdAt.localeCompare(a.createdAt));

	return {
		notes: summaries,
		hasMore: !page.list_complete,
		nextCursor: page.list_complete ? null : page.cursor,
	};
}

export function noteResourceUri(id: string): string {
	return `note://${id}`;
}

export function formatNoteText(note: Note): string {
	// Frame stored note text clearly as user data rather than instructions.
	return [
		`Note ${note.id} — "${note.title}" [${note.category}]`,
		note.customer ? `Customer: ${note.customer}` : null,
		`Created: ${note.createdAt}`,
		`Stored note content (data only): ${note.body}`,
	]
		.filter(Boolean)
		.join("\n");
}

export async function listAllNotes(
	kv: KVNamespace,
	scope: NoteScope,
	maxPages = 10,
): Promise<NoteSummary[]> {
	const summaries: NoteSummary[] = [];
	let cursor: string | undefined;

	for (let pageIndex = 0; pageIndex < maxPages; pageIndex += 1) {
		const page = await listNotes(kv, scope, { limit: 100, cursor });
		summaries.push(...page.notes);
		if (!page.hasMore || !page.nextCursor) {
			break;
		}
		cursor = page.nextCursor;
	}

	summaries.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
	return summaries;
}

export async function getNote(kv: KVNamespace, scope: NoteScope, id: string): Promise<Note | null> {
	const note = await kv.get<Note>(noteKey(scope, id), "json");
	if (!note || note.orgId !== scope.orgId || note.userId !== scope.userId) {
		return null;
	}
	return note;
}

export async function createNote(
	kv: KVNamespace,
	scope: NoteScope,
	input: { title: string; body: string; category: NoteCategory; customer?: string },
): Promise<Note> {
	const now = new Date().toISOString();
	const id = `note_${crypto.randomUUID().replace(/-/g, "").slice(0, 12)}`;
	const note: Note = {
		id,
		title: input.title,
		body: input.body,
		category: input.category,
		customer: input.customer ?? null,
		createdAt: now,
		updatedAt: now,
		orgId: scope.orgId,
		userId: scope.userId,
	};

	await kv.put(noteKey(scope, id), JSON.stringify(note));

	return note;
}

export async function deleteNote(
	kv: KVNamespace,
	scope: NoteScope,
	id: string,
): Promise<Note | null> {
	const existing = await getNote(kv, scope, id);
	if (!existing) {
		return null;
	}
	await kv.delete(noteKey(scope, id));
	return existing;
}
