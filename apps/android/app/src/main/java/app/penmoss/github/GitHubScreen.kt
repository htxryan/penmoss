package app.penmoss.github

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.filled.MoreVert
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ListItem
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.penmoss.analytics.trackedClick
import app.penmoss.feedback.FeedbackOutboxRoute
import app.penmoss.ui.common.BackButton
import app.penmoss.ui.common.ConfirmDialog
import app.penmoss.ui.common.IconAndText
import app.penmoss.ui.common.TextButton
import app.penmoss.ui.common.copyText
import app.penmoss.ui.common.openUrl
import app.penmoss.ui.common.roles
import app.penmoss.ui.settings.settingRow
import kotlinx.coroutines.launch

/**
 * Settings → GitHub (PEN-146; replaces About, A1012): the GitHub accounts this phone uses (several
 * since A1616: a work account beside a personal one), each with Sign Out and, beside the first,
 * Use for Send Feedback; Add Account (GitHub's device flow, [signIn], its code shown before GitHub's
 * page opens) or Use a Token Instead…; what the accounts are used for, Send Feedback opening the
 * form; and the feedback still on the phone ([outbox], A1046). The version is on What's New alone.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun GitHubScreen(
    /** The accounts, the primary (Send Feedback's) first. */
    accounts: List<GitHubAccount>,
    signIn: SignInState,
    canSignIn: Boolean,
    onSignIn: () -> Unit,
    onCancelSignIn: () -> Unit,
    onSignOut: (login: String?) -> Unit,
    onToken: () -> Unit,
    onBack: () -> Unit,
    repo: String = "htxryan/penmoss",
    /** Send Feedback's form, where it can open (a notebook's screens); null on the app's home. */
    onSendFeedback: (() -> Unit)? = null,
    /** The feedback outbox ([FeedbackOutboxRoute]): nothing while it is empty. */
    outbox: @Composable () -> Unit = {},
    /** Makes an account the primary one: Send Feedback files with it. */
    onMakePrimary: (login: String?) -> Unit = {},
    /** Copies the waiting code and opens GitHub's page for it. */
    onOpenGitHub: (code: String, uri: String) -> Unit = { _, _ -> },
) {
    var signingOut by rememberSaveable { mutableStateOf<String?>(null) }
    val named = { login: String? -> login?.let { "@$it" } ?: "Token (Account Not Named)" }
    Scaffold(topBar = { TopAppBar(title = { Text("GitHub") }, navigationIcon = { BackButton(onBack) }) }) { padding ->
        Column(Modifier.fillMaxSize().padding(padding).verticalScroll(rememberScrollState()).padding(vertical = 8.dp)) {
            if (accounts.isEmpty()) {
                ListItem(
                    modifier = Modifier.settingRow("github"),
                    headlineContent = { Text("Not Signed In", Modifier.testTag("githubLogin")) },
                    supportingContent = { Text("Sign in so Send Feedback can file issues in $repo, and to pick repositories when adding a notebook.") },
                )
            }
            for ((at, account) in accounts.withIndex()) {
                var menu by remember { mutableStateOf(false) }
                val key = account.login.orEmpty()
                ListItem(
                    modifier = (if (at == 0) Modifier.settingRow("github") else Modifier).testTag("githubAccount-$key"),
                    headlineContent = { Text(account.login ?: "Signed In", Modifier.testTag(if (account.primary) "githubLogin" else "githubLogin-$key")) },
                    supportingContent = {
                        Text(if (account.primary) "Send Feedback uses it · kept on this phone, encrypted by the Android Keystore" else "Kept on this phone, encrypted by the Android Keystore")
                    },
                    trailingContent = {
                        Box {
                            app.penmoss.ui.common.TipIconButton(
                                androidx.compose.material.icons.Icons.Default.MoreVert,
                                "Options for ${named(account.login)}",
                                onClick = trackedClick("settings.github.account-menu") { menu = true },
                                modifier = Modifier.testTag("githubAccountMenu-$key"),
                            )
                            androidx.compose.material3.DropdownMenu(expanded = menu, onDismissRequest = { menu = false }) {
                                if (!account.primary) {
                                    androidx.compose.material3.DropdownMenuItem(
                                        text = { Text("Use for Send Feedback") },
                                        onClick = trackedClick("settings.github.make-primary") { menu = false; onMakePrimary(account.login) },
                                        modifier = Modifier.testTag("githubMakePrimary"),
                                    )
                                }
                                androidx.compose.material3.DropdownMenuItem(
                                    text = { Text("Sign Out") },
                                    onClick = trackedClick("settings.github.sign-out") { menu = false; signingOut = key },
                                    modifier = Modifier.testTag("githubSignOut"),
                                )
                            }
                        }
                    },
                )
            }
            when (signIn) {
                is SignInState.Waiting -> Column(Modifier.padding(horizontal = 16.dp, vertical = 8.dp).testTag("githubSignInWaiting")) {
                    Text("Enter this code on GitHub:", style = MaterialTheme.roles.body)
                    Text(signIn.userCode, Modifier.testTag("githubUserCode"), style = MaterialTheme.roles.display)
                    Text(
                        "at ${signIn.verificationUri}. Penmoss waits here until you approve it." +
                            if (accounts.isNotEmpty()) " To add another account, check the one GitHub’s page shows at the top right, and switch there if it isn’t it." else "",
                        Modifier.testTag("githubSignInHint"),
                        style = MaterialTheme.roles.help,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        // The code first, then GitHub's page (Ryan's Android feedback, 15 Nov 2026).
                        app.penmoss.ui.common.Button(onClick = trackedClick("settings.github.sign-in.copy-code") { onOpenGitHub(signIn.userCode, signIn.verificationUri) }, Modifier.testTag("githubSignInOpen")) { IconAndText("external-link", "Copy Code and Open GitHub") }
                        TextButton(onClick = trackedClick("settings.github.sign-in.cancel", onCancelSignIn), Modifier.testTag("githubSignInCancel")) { IconAndText("x", "Cancel") }
                    }
                }
                else -> {
                    signInWords(signIn)?.let {
                        Text(
                            it,
                            Modifier.padding(horizontal = 16.dp, vertical = 4.dp).semantics { liveRegion = LiveRegionMode.Polite }.testTag("githubSignInMessage"),
                            style = MaterialTheme.roles.body,
                            color = if (signIn is SignInState.Failed || signIn is SignInState.Denied) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.onSurface,
                        )
                    }
                    Row(Modifier.padding(horizontal = 16.dp, vertical = 8.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        if (canSignIn) {
                            app.penmoss.ui.common.Button(onClick = trackedClick("settings.github.sign-in.start", onSignIn), Modifier.testTag("githubSignIn")) {
                                if (accounts.isEmpty()) IconAndText("log-in", "Sign In with GitHub") else IconAndText("user-plus", "Add Account")
                            }
                        }
                        app.penmoss.ui.common.OutlinedButton(onClick = trackedClick("settings.github.token.open", onToken), Modifier.settingRow("github-token").testTag("githubUseToken")) { IconAndText("key-round", if (accounts.isEmpty()) "Use a Token Instead…" else "Add with a Token…") }
                    }
                    if (accounts.isNotEmpty()) {
                        Text(
                            "Add Account signs in to another GitHub account, such as a work one, beside these. Signing in as one already here renews it.",
                            Modifier.padding(horizontal = 16.dp, vertical = 4.dp).testTag("githubAddHelp"),
                            style = MaterialTheme.roles.help,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                    }
                }
            }
            Text(
                "Used For",
                Modifier.padding(start = 16.dp, end = 16.dp, top = 16.dp, bottom = 8.dp).semantics { heading() },
                style = MaterialTheme.roles.listHead,
                color = MaterialTheme.colorScheme.primary,
            )
            ListItem(
                headlineContent = { Text("Add Notebook") },
                supportingContent = { Text("Lists each account’s repositories. A notebook keeps a copy of the token of the account it was added with, so it syncs as that account.") },
            )
            ListItem(
                headlineContent = { Text("Send Feedback") },
                supportingContent = {
                    Text(
                        "Opens issues in $repo with the first account: a bug report or a feature request, with where you are in the app and the note’s details, never its text." +
                            if (onSendFeedback == null) " Send it from a notebook’s ⋮ menu." else "",
                    )
                },
                trailingContent = if (onSendFeedback != null) ({ Text("›", style = MaterialTheme.roles.rowLabel) }) else null,
                modifier = (if (onSendFeedback != null) Modifier.clickable(role = Role.Button, onClick = trackedClick("settings.github.send-feedback", onSendFeedback)) else Modifier).settingRow("send-feedback").testTag("githubSendFeedback"),
            )
            Text(
                "A notebook’s own repository uses the token typed on its Git tab, or the account it was added with.",
                Modifier.padding(horizontal = 16.dp, vertical = 4.dp),
                style = MaterialTheme.roles.help,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
            outbox()
        }
    }
    signingOut?.let { key ->
        val account = accounts.firstOrNull { it.login.orEmpty() == key }
        ConfirmDialog(
            title = "Sign Out of ${named(account?.login)}?",
            body = "This phone forgets the account; notebooks added with it keep their own copy and keep syncing." +
                if (account?.primary == true) {
                    if (accounts.size > 1) " Send Feedback moves to ${named(accounts[1].login)}." else " Feedback waits on the phone until you sign in again."
                } else "",
            confirmLabel = "Sign Out",
            confirmEvent = "settings.github.sign-out.confirm",
            cancelEvent = "settings.github.sign-out.cancel",
            onConfirm = {
                signingOut = null
                onSignOut(account?.login)
            },
            onDismiss = { signingOut = null },
            confirmTag = "githubSignOutConfirm",
        )
    }
}

/**
 * Settings → GitHub's accounts, wired to the phone (A1616): Settings' own screen, and the same page
 * opened from Add Notebook's Use a Different GitHub Account. GitHub's code shows before its page
 * opens; Copy Code and Open GitHub copies it and opens the page.
 */
@Composable
fun GitHubAccountsRoute(
    device: app.penmoss.DeviceGraph,
    onToken: () -> Unit,
    onBack: () -> Unit,
    onSendFeedback: (() -> Unit)? = null,
    outbox: @Composable () -> Unit = {},
) {
    val context = LocalContext.current
    val store = device.githubToken
    val signIn by device.githubSignIn.state.collectAsStateWithLifecycle()
    val accounts by store.liveAccounts.collectAsStateWithLifecycle()
    val scope = rememberCoroutineScope()
    GitHubScreen(
        accounts = accounts,
        signIn = signIn,
        canSignIn = device.githubSignIn.available,
        onSignIn = { device.githubSignIn.start(device.scope) },
        onOpenGitHub = { code, uri ->
            context.copyText("GitHub code", code)
            context.openUrl(uri)
        },
        onCancelSignIn = device.githubSignIn::cancel,
        onSignOut = { login ->
            store.remove(login)
            device.githubSignIn.reset()
        },
        onMakePrimary = store::makePrimary,
        onToken = onToken,
        onBack = {
            scope.launch { device.githubSignIn.reset() }
            onBack()
        },
        repo = device.githubFeedback.repo,
        onSendFeedback = onSendFeedback,
        outbox = outbox,
    )
}

/** What the screen says of a sign-in that has ended, in plain words; null with nothing to say. */
internal fun signInWords(state: SignInState): String? = when (state) {
    SignInState.Idle, is SignInState.Waiting -> null
    is SignInState.SignedIn -> state.message
    // The Mac's words (`device-sign-in.ts`), here and in the first run.
    SignInState.Denied -> "GitHub says the sign-in was not approved."
    SignInState.Expired -> "The code ran out before it was approved. Sign in again for a new one."
    SignInState.Cancelled -> "Sign-in cancelled."
    is SignInState.Failed -> state.message
}
