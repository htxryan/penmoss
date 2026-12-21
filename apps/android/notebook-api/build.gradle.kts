// The notebook API and sync engine (PEN-414, A1986): plain Kotlin on the JVM so its types,
// sync rules, and test fixtures compile without editor bridge codecs or UI shared data.
// `engine-git` depends on this module alone so word-list and UI-rule edits never invalidate
// the cross-engine tests.
plugins {
    alias(libs.plugins.kotlin.jvm)
    alias(libs.plugins.kotlin.serialization)
    // Contracts, FakeNotebookApi, and InMemorySyncStore shared by :bridge, :shared-rules, :engine-git, and :app.
    `java-test-fixtures`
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

dependencies {
    api(libs.coroutines.core)
    api(libs.serialization.json)

    testImplementation(libs.junit)
    testImplementation(libs.coroutines.test)
}

abstract class NotebookApiTestArguments : CommandLineArgumentProvider {
    /** Test scratch files go under build/, not the shared machine's /tmp (never fill /tmp). */
    @get:Internal
    abstract val scratch: DirectoryProperty

    override fun asArguments(): List<String> = listOf(
        "-Djava.io.tmpdir=${scratch.get().asFile.absolutePath}",
    )
}

tasks.test {
    val scratch = layout.buildDirectory.dir("test-tmp")
    doFirst { scratch.get().asFile.mkdirs() }
    jvmArgumentProviders.add(
        objects.newInstance(NotebookApiTestArguments::class.java).apply {
            this.scratch.set(scratch)
        },
    )
}
