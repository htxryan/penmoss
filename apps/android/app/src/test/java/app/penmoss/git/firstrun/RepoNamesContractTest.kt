package app.penmoss.git.firstrun

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

/**
 * Names in Add Notebook are core's (`@penmoss/core/repo-names`): every case core wrote to
 * `apps/android/contract/repo-names-v1.json` comes out the same from [nameFromRepo],
 * [repoNameOf], [defaultRepoName] and [folderNameProblem].
 */
class RepoNamesContractTest {
    private val contract: JsonObject = Json.parseToJsonElement(
        (System.getProperty("penmoss.contract")?.let { File(it).resolveSibling("repo-names-v1.json") } ?: File("../contract/repo-names-v1.json")).readText(),
    ).jsonObject

    private fun check(key: String, rule: (String) -> String?) {
        val cases = contract.getValue(key).jsonArray.map { it.jsonArray }
        assertTrue(cases.size >= 5)
        val wrong = cases.mapNotNull { pair ->
            val input = pair[0].jsonPrimitive.content
            val want = pair[1].takeUnless { it is JsonNull }?.jsonPrimitive?.content
            val got = rule(input)
            if (got == want) null else "$key(\"$input\"): core \"$want\", Kotlin \"$got\""
        }
        assertEquals(emptyList<String>(), wrong)
    }

    @Test
    fun everyNameIsCores() {
        check("nameFromRepo", ::nameFromRepo)
        check("repoNameOf", ::repoNameOf)
        check("defaultRepoName", ::defaultRepoName)
        check("folderNameProblem", ::folderNameProblem)
    }
}
