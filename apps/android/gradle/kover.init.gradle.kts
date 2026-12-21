// Kover, only for `task android:coverage` (PEN-402, A1968): the normal build never resolves or
// applies it, so `android:test` and CI's tests run uninstrumented and need no extra plugin.
initscript {
    repositories {
        mavenCentral()
        gradlePluginPortal()
    }
    dependencies { classpath("org.jetbrains.kotlinx:kover-gradle-plugin:0.9.11") }
}

allprojects {
    if (name in setOf("notebook-api", "bridge", "shared-rules", "engine-git")) {
        apply<kotlinx.kover.gradle.plugin.KoverGradlePlugin>()
    }
}
