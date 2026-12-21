package app.penmoss.data

import androidx.room.Entity
import androidx.room.Index

/**
 * One tag of one note (T40 P6, FD3, TG1), frontmatter or inline, as `/sync/changes` last said:
 * the search's Tag filter offline, and the tag browser.
 */
@Entity(tableName = "note_tags", primaryKeys = ["noteId", "tag"], indices = [Index("tag")])
data class NoteTagEntity(val noteId: String, val tag: String)

/**
 * One property of one note (B5): its name, its place among the note's properties and its value
 * as JSON, as `/sync/changes` last said, so bases list notes' values offline. Kept beside the
 * note as its tags are; never read from the note's bytes here (A11).
 */
@Entity(tableName = "note_properties", primaryKeys = ["noteId", "name"], indices = [Index("name")])
data class NotePropertyEntity(val noteId: String, val name: String, val position: Int, val value: String)

/** A note's `aliases` property (PEN-365): its value as JSON, with the note's title and edit time. */
data class AliasRow(val noteId: String, val value: String, val title: String, val updatedAt: Long)

/** A tag and how many live notes carry it (T40 P6). */
data class TagCountRow(val tag: String, val notes: Int)
