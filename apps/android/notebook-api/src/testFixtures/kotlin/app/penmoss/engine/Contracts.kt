package app.penmoss.engine

import java.io.File

/**
 * Reads shared JSON contracts from `apps/android/contract/` (PEN-412 / T10). Resolves relative to
 * the `-Dpenmoss.contract` property passed by Gradle's `EngineTestArguments` (with `../contract/`
 * fallback for IDE single-test runs), so every module's contract tests share one lookup path.
 */
object Contracts {
    fun file(name: String): File =
        System.getProperty("penmoss.contract")
            ?.let { File(it).resolveSibling(name) }
            ?: File("../contract/$name")

    fun dir(): File =
        System.getProperty("penmoss.contract")
            ?.let { File(it).parentFile }
            ?: File("../contract")

    fun read(name: String): String = file(name).readText()
}
