package app.penmoss.ui

import androidx.compose.runtime.Composable

/**
 * The dialogs and sheets over every screen (A6, PEN-412): dispatches to focused hosts in
 * `RootFolderDialogs.kt`, `RootPickerDialogs.kt`, and `RootItemDialogs.kt`.
 */
@Composable
internal fun RootDialogs(root: RootUi) {
    val others = transferOffer(root)
    root.templatePick?.let { TemplatePickerHost(root, it) }
    root.folderClash?.let { FolderClashHost(root, it) }
    root.tagging?.let { TagNotesHost(root, it) }
    root.acting?.let { NoteActionsHost(root, it, others) }
    root.folderActing?.let { FolderSheetHost(root, it, others) }
    root.sheets.folderDescribing?.let { FolderDescribeHost(root, it) }
    root.folderNaming?.let { FolderNamingHost(root, it) }
    root.transferring?.let { TransferPickerHost(root, it, others) }
    root.newItemAsk?.let { NewItemHost(root, it) }
    root.newBaseAsk?.let { NewBaseHost(root, it) }
    root.folderDeleting?.let { FolderDeleteHost(root, it) { root.folderDeleting = null } }
    root.folderKeyCounter?.let { FolderKeysHost(root, it) }
    root.folderMigratingKeys?.let { FolderMigrateKeysHost(root, it) }
    root.choosing?.let { FolderPickerHost(root, it) }
}
