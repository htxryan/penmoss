package app.penmoss.capture

import app.penmoss.engine.api.CaptureRequest
import org.junit.Assert.assertEquals
import org.junit.Test

/** What is chosen on the capture sheet before Settings is read is never put back by it. */
class CapturePicksTest {
    private fun CaptureUi.started(picks: CapturePicks) =
        startedFrom(picks, destination = CaptureRequest.INBOX, pageText = true, screenshot = true)

    @Test
    fun settingsStartWhatNobodyChose() {
        assertEquals(
            CaptureUi(text = "Milk", destination = CaptureRequest.INBOX, pageText = true, screenshot = true),
            CaptureUi(text = "Milk").started(CapturePicks()),
        )
    }

    @Test
    fun aChoiceMadeBeforeSettingsWereReadStays() {
        assertEquals(CaptureUi(destination = CaptureRequest.INBOX, pageText = false, screenshot = true), CaptureUi(pageText = false).started(CapturePicks(pageText = false)))
        assertEquals(
            CaptureUi(destination = CaptureRequest.DAILY, pageText = true, screenshot = false),
            CaptureUi().started(CapturePicks(destination = CaptureRequest.DAILY, screenshot = false)),
        )
    }
}
