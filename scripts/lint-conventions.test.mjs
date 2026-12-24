import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import {
  findComposableApiCalls,
  findSuspendingRunCatching,
  findUnscrolled,
  runConventions,
  scanTrackedControls,
} from './lint-conventions.mjs';

describe('lint-conventions', () => {
  it('detects untracked controls, dialogs, fields, short reasons, and dynamic ids', () => {
    const dir = mkdtempSync(join(tmpdir(), 'penmoss-control-scan-'));
    try {
      writeFileSync(
        join(dir, 'Bare.kt'),
        [
          'package x',
          'fun Screen() {',
          '    TextButton(onClick = { go() }) { Text("Go") }',
          '    TextButton(onClick = trackedClick("feedback.send") { go() }) { Text("Send") }',
          '    Row(Modifier.clickable { open() }) {}',
          '    Row(Modifier.clickable(onClick = trackedClick("tags.row.show") { open() })) {}',
          '    // untracked: swallows taps over the preview',
          '    Box(Modifier.clickable(enabled = false) {})',
          '    Switch(checked = on, onCheckedChange = null)',
          '    Switch(checked = on, onCheckedChange = trackedToggle("settings.switch") { set(it) })',
          '    IconButton(onClick = { commands.run("app.search", source = "button") }) {}',
          '    Text("Button(onClick = { })")',
          '    AlertDialog(onDismissRequest = {}, title = { Text("Delete This?") })',
          '    val d = rememberTrackedDialog("confirm")',
          '    AlertDialog(onDismissRequest = {}, confirmButton = { TextButton(onClick = d.done(trackedClick("x.y-$z") {})) {} })',
          '}',
          'fun TextButton(onClick: () -> Unit) {}',
        ].join('\n'),
      );
      writeFileSync(
        join(dir, 'Dialogs.kt'),
        [
          'package x',
          'fun Screen() {',
          '    PenmossDialog(title = "Rename", onDismiss = {}) { OutlinedTextField(value = n, onValueChange = { n = it }) }',
          '    val d = rememberTrackedDialog("tagRename")',
          '    PenmossDialog(title = "Rename", onDismiss = {}, confirm = { DialogButton("Save", onClick = save) }) {}',
          '    PenmossDialog(title = "Rename", onDismiss = {}, confirm = { DialogButton("Save", event = "tags.pane.rename.submit", onClick = save) }) {}',
          '}',
        ].join('\n'),
      );
      writeFileSync(
        join(dir, 'Fields.kt'),
        [
          'package x',
          'fun Screen() {',
          '    val d = rememberTrackedDialog("folderName")',
          '    OutlinedTextField(value = q, onValueChange = { q = it })',
          '    AlertDialog(onDismissRequest = {}, text = { OutlinedTextField(value = n, onValueChange = { n = it }) })',
          '    AlertDialog(onDismissRequest = {}, text = { OutlinedTextField(value = n, onValueChange = { n = it }, modifier = Modifier.typedLength("folderName", "name", n)) })',
          '    ModalBottomSheet(onDismissRequest = {}) {',
          '        TextField(value = n, onValueChange = { n = it })',
          "        // untracked: the picker's own filter field",
          '        TextField(value = n, onValueChange = { n = it })',
          '    }',
          '}',
        ].join('\n'),
      );
      writeFileSync(
        join(dir, 'More.kt'),
        [
          'package x',
          'fun Screen() {',
          '    Slider(value = v, onValueChange = { v = it }, onValueChangeFinished = { save() })',
          '    Slider(value = v, onValueChange = { v = it }, onValueChangeFinished = trackedClick("settings.font.size") { save() })',
          '    RangeSlider(value = r, onValueChange = { r = it })',
          '    ExposedDropdownMenuBox(expanded = open, onExpandedChange = { open = it }) { DropdownMenuItem(text = {}, onClick = trackedClick("a.b") {}) }',
          '    ExposedDropdownMenuBox(expanded = open, onExpandedChange = { open = it }, modifier = Modifier.trackedId("theme-editor.font")) {}',
          '    PullToRefreshBox(isRefreshing = busy, onRefresh = refresh) {}',
          '    PullToRefreshBox(isRefreshing = busy, onRefresh = trackedClick("home.pull-to-refresh", refresh)) {}',
          '    Box(Modifier.pointerInput(Unit) { detectTapGestures { pick(it) } })',
          '    Box(Modifier.pointerInput(Unit) { detectTapGestures { Analytics.click("colour-picker.wheel"); pick(it) } })',
          '    Box(Modifier.pointerInput(Unit) { detectDragGestures { _, _ -> } })',
          '    pushLink(LinkAnnotation.Url(url, styles))',
          '    pushLink(LinkAnnotation.Url(url, styles, linkInteractionListener = { Analytics.click("markdown-preview.link") }))',
          '    Primary("Continue", "first-run-continue", "arrow-right") { go() }',
          '    Plain("Open", "first-run-open", "folder-open", event = "firstrun.setup.open-now") { go() }',
          '    Options(pick, listOf(Option(1, "One", "", "one"))) { pick = it }',
          '    Link("Refresh", "first-run-refresh", "refresh-cw", event = "firstrun.list.refresh", onClick = refresh)',
          '    DropdownMenuItem(text = { Text("Copy", Modifier.tracked("note.copy")) }, onClick = { copy() })',
          '    Card(onClick = { open() }) { Text("Open", Modifier.tracked("note.open")) }',
          '    Row(Modifier.clickable(onClick = { open() }) ) { IconButton(onClick = trackedClick("x.y") {}) {} }',
          '    // untracked: shield',
          '    Box(Modifier.clickable {})',
          '    // untracked: swallows taps over the preview',
          '    Box(Modifier.clickable {})',
          '    Plain("Open", "first-run-open", "folder-open") { go() }',
          '    Link("Refresh", "first-run-refresh", "refresh-cw", onClick = refresh)',
          '}',
        ].join('\n'),
      );

      const result = scanTrackedControls(dir);
      assert.deepEqual(result.problems, [
        'Bare.kt:3: TextButton has no tracked id or command',
        'Bare.kt:5: clickable has no tracked id or command',
        'Bare.kt:13: AlertDialog is not tracked by name (rememberTrackedDialog)',
        'Bare.kt:15: "x.y-$z" is built from data',
        'Dialogs.kt:5: DialogButton has no event =',
        'Dialogs.kt:3: PenmossDialog is not tracked by name (rememberTrackedDialog)',
        'Dialogs.kt:3: OutlinedTextField in a dialog records no typed length (typedLength)',
        'Fields.kt:5: OutlinedTextField in a dialog records no typed length (typedLength)',
        'Fields.kt:8: TextField in a dialog records no typed length (typedLength)',
        'More.kt:19: DropdownMenuItem has no tracked id or command',
        'More.kt:20: Card has no tracked id or command',
        'More.kt:6: ExposedDropdownMenuBox has no tracked id or command',
        'More.kt:8: PullToRefreshBox has no tracked id or command',
        'More.kt:13: LinkAnnotation.Url has no tracked id or command',
        'More.kt:3: Slider has no tracked onValueChangeFinished',
        'More.kt:5: RangeSlider has no tracked onValueChangeFinished',
        'More.kt:15: Primary has no event =',
        'More.kt:17: Options has no event =',
        'More.kt:26: Plain has no event =',
        'More.kt:27: Link has no event =',
        'More.kt:10: pointerInput tap gesture has no tracked id or command',
        'More.kt:22: `// untracked:` needs a reason of three words or more',
        'More.kt:21: clickable has no tracked id or command',
        'More.kt:23: clickable has no tracked id or command',
      ]);
      assert.deepEqual(
        result.uses.filter((u) => u.where.startsWith('Bare.kt')).map((u) => `${u.kind} ${u.name}`),
        ['click feedback.send', 'click tags.row.show', 'click settings.switch', 'dialog confirm'],
      );
      assert.deepEqual(
        result.uses
          .filter((u) => u.where.startsWith('Dialogs.kt'))
          .map((u) => `${u.kind} ${u.name}`),
        ['click tags.pane.rename.submit', 'dialog tagRename'],
      );
      assert.deepEqual(
        result.uses
          .filter((u) => u.where.startsWith('Fields.kt'))
          .map((u) => `${u.kind} ${u.name}`),
        ['dialog folderName', 'input folderName'],
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('flags runCatching inside suspend functions and coroutine builders, ignoring plain sync parsing', () => {
    const sample = [
      'fun syncParse(raw: String) = runCatching { raw.toInt() }.getOrNull()',
      'suspend fun fetch() {',
      '    runCatching { api.get() }',
      '}',
      'suspend fun exprFetch() = runCatching { api.get() }.getOrNull()',
      'fun launchWork(scope: CoroutineScope) {',
      '    scope.launch {',
      '        runCatching { api.post() }',
      '    }',
      '    // runCatching { ignored in comment }',
      '}',
      '@Composable fun Ui() {',
      '    LaunchedEffect(Unit) { runCatching { api.ping() } }',
      '}',
    ].join('\n');
    assert.deepEqual(findSuspendingRunCatching(sample), [3, 5, 8, 13]);
  });

  it('flags graph.api.* inside @Composable functions while allowing state holders', () => {
    const sample = [
      'class GoodModel(private val graph: NotebookGraph) {',
      '    suspend fun load() = graph.api.listTasks()',
      '}',
      '@Composable',
      'internal fun BadScreen(graph: NotebookGraph) {',
      '    LaunchedEffect(Unit) { graph.api.listTasks() }',
      '}',
    ].join('\n');
    assert.deepEqual(findComposableApiCalls(sample), [6]);
  });

  it('flags the engine called through another graph, but not the engine handed to a holder', () => {
    const sample = [
      '@Composable',
      'internal fun rememberThings(hub: GitNotebookHub, root: RootUi) {',
      '    val a = { id: String -> hub.graph(id).api.aiSetting(null) }',
      '    val b = { root.graph.api.templates() }',
      '    val model = remember { SendToModel(root.graph.api, scope) }',
      '}',
    ].join('\n');
    assert.deepEqual(findComposableApiCalls(sample), [3, 4]);
  });

  it('flags a sheet or a calendar that never scrolls', () => {
    const sample = [
      'fun Menus() {',
      '    ModalBottomSheet(onDismissRequest = close) { Column { Rows() } }',
      '    ModalBottomSheet(onDismissRequest = close) { Column(Modifier.verticalScroll(state)) { Rows() } }',
      '    ModalBottomSheet(onDismissRequest = close) { LazyColumn { rows() } }',
      '    ModalBottomSheet(onDismissRequest = close, content = content)',
      '    DatePicker(state)',
      '    DatePicker(state, Modifier.verticalScroll(rememberScrollState()))',
      '}',
    ].join('\n');
    assert.deepEqual(findUnscrolled(sample), [2, 6]);
  });

  it('passes against the live Android sources', () => {
    const errors = runConventions(process.cwd());
    assert.deepEqual(errors, []);
  });
});
