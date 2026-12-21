// Shared Android/Mac data, rules, and shipped catalogues (PEN-414, A1986): plain Kotlin on
// the JVM, separated from :notebook-api so editing word lists, themes, shortcuts, or badges
// never re-runs :engine-git's cross-engine tests.
plugins {
    alias(libs.plugins.kotlin.jvm)
    alias(libs.plugins.kotlin.serialization)
}

kotlin {
    compilerOptions {
        jvmTarget.set(org.jetbrains.kotlin.gradle.dsl.JvmTarget.JVM_17)
    }
}

java {
    sourceCompatibility = JavaVersion.VERSION_17
    targetCompatibility = JavaVersion.VERSION_17
}

// The built-in themes (T40 P1, A412) ship with the app: contract/themes-v1.json, made from
// @penmoss/ui and checked by the editor page's vitest, is a resource of this module, and so is
// the web's command registry, contract/shortcuts-v1.json (T40 P9, A492), and usage analytics'
// shipped runtime catalogue, contract/analytics-catalogue-v1.json (PEN-137, A1989). Copied on their own into a generated folder,
// so no other resource of the module is filtered.
val contractResources = tasks.register<Copy>("contractResources") {
    from(rootProject.file("contract/themes-v1.json"))
    from(rootProject.file("contract/shortcuts-v1.json"))
    // Usage analytics' runtime catalogue (PEN-137, A1989): slim catalogue only, without test vectors.
    from(rootProject.file("contract/analytics-catalogue-v1.json"))
    into(layout.buildDirectory.dir("generated/contract-resources"))
}

// The Characters a line symbol is chosen from (A1569): the web's own file, written by
// scripts/characters.mjs, with the notice its data's licences ask for beside it.
val characterResources = tasks.register<Copy>("characterResources") {
    from(rootProject.file("../../packages/core/data/characters.json"))
    from(rootProject.file("../../packages/core/data/NOTICE.txt")) { rename { "characters-NOTICE.txt" } }
    into(layout.buildDirectory.dir("generated/character-resources"))
}

// The dad jokes Home's heading draws from (PEN-10): core's own list, the one copy the web app
// imports too, so a joke added there reaches both apps.
val jokeResources = tasks.register<Copy>("jokeResources") {
    from(rootProject.file("../../packages/core/data/dad-jokes.json"))
    into(layout.buildDirectory.dir("generated/joke-resources"))
}

// The open source notices (A1580): the web's file, which holds the Characters' notice and
// Lucide's licence, shown by Settings → What's New.
val noticeResources = tasks.register<Copy>("noticeResources") {
    from(rootProject.file("../web/public/third-party-notices.txt"))
    into(layout.buildDirectory.dir("generated/notice-resources"))
}

sourceSets {
    main {
        resources.srcDir(contractResources)
        resources.srcDir(characterResources)
        resources.srcDir(jokeResources)
        resources.srcDir(noticeResources)
    }
}

dependencies {
    api(project(":notebook-api"))

    testImplementation(testFixtures(project(":notebook-api")))
    testImplementation(libs.junit)
    testImplementation(libs.coroutines.test)
}

/**
 * Only the contracts :shared-rules tests read (architecture review A8, PEN-414), so changes to
 * unrelated contracts never bust this module's build cache.
 */
abstract class SharedRulesTestArguments : CommandLineArgumentProvider {
    @get:InputFiles
    @get:PathSensitive(PathSensitivity.RELATIVE)
    abstract val contractFiles: ConfigurableFileCollection

    @get:Internal
    abstract val contractsDir: DirectoryProperty

    @get:Internal
    abstract val scratch: DirectoryProperty

    override fun asArguments(): List<String> = listOf(
        "-Djava.io.tmpdir=${scratch.get().asFile.absolutePath}",
        "-Dpenmoss.contract=${contractsDir.get().file("bridge-v1.json").asFile.absolutePath}",
    )
}

tasks.test {
    val scratch = layout.buildDirectory.dir("test-tmp")
    doFirst { scratch.get().asFile.mkdirs() }
    val root = rootProject.layout.projectDirectory
    jvmArgumentProviders.add(
        objects.newInstance(SharedRulesTestArguments::class.java).apply {
            contractFiles.from(
                root.file("contract/badge-v1.json"),
                root.file("contract/colour-lock-v1.json"),
                root.file("contract/deep-links-v1.json"),
                root.file("contract/glyph-search-v1.json"),
                root.file("contract/order-keys-v1.json"),
                root.file("contract/property-names-v1.json"),
                root.file("contract/settings-v1.json"),
                root.file("contract/shortcuts-v1.json"),
                root.file("contract/tag-tree-v1.json"),
                root.file("contract/tags-v1.json"),
                root.file("contract/theme-contrast-v1.json"),
                root.file("contract/themes-v1.json"),
                root.file("contract/tree-sort-v1.json"),
            )
            contractsDir.set(root.dir("contract"))
            this.scratch.set(scratch)
        },
    )
    // The badges' Lucide icons the app ships (A1579), which NotebookBadgesTest checks.
    inputs.files(root.file("app/src/main/assets/lucide/icons.txt")).withPropertyName("lucideIcons")
}
