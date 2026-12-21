// The WebView editor, graph, and plugin bridge protocols (PEN-414, A1986): plain Kotlin on
// the JVM, separated from :notebook-api so bridge message changes never re-run :engine-git.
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

dependencies {
    api(project(":notebook-api"))
    api(project(":shared-rules"))

    testImplementation(testFixtures(project(":notebook-api")))
    testImplementation(libs.junit)
    testImplementation(libs.coroutines.test)
}

/**
 * Only the bridge contracts (`bridge-v1.json`, `graph-v1.json`, `plugin-v1.json`) that :bridge
 * tests read (architecture review A8, PEN-414).
 */
abstract class BridgeTestArguments : CommandLineArgumentProvider {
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
        objects.newInstance(BridgeTestArguments::class.java).apply {
            contractFiles.from(
                root.file("contract/bridge-v1.json"),
                root.file("contract/graph-v1.json"),
                root.file("contract/plugin-v1.json"),
            )
            contractsDir.set(root.dir("contract"))
            this.scratch.set(scratch)
        },
    )
}
