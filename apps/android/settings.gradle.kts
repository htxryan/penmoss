// The Penmoss Android app (T32): the Compose shell (app), its notebook API (notebook-api), editor
// bridge (bridge), shared rules (shared-rules), and git engine over JGit (engine-git, A10, A1986).
// See docs/android.md.
pluginManagement {
    repositories {
        google()
        mavenCentral()
        gradlePluginPortal()
    }
}

dependencyResolutionManagement {
    repositoriesMode.set(RepositoriesMode.FAIL_ON_PROJECT_REPOS)
    repositories {
        google()
        mavenCentral()
    }
}

rootProject.name = "penmoss-android"
include(":notebook-api", ":bridge", ":shared-rules", ":engine-git", ":app")
