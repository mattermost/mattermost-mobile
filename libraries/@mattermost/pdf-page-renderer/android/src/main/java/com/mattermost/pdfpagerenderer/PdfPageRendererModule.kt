package com.mattermost.pdfpagerenderer

import android.graphics.Bitmap
import android.graphics.Color
import android.net.Uri
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.mattermost.pdfium.PdfBridge
import com.mattermost.pdfium.exceptions.InvalidPasswordException
import com.mattermost.pdfium.exceptions.PasswordRequiredException
import java.io.File
import java.io.FileOutputStream
import java.util.concurrent.Executors
import kotlin.math.min
import kotlin.math.roundToInt

class PdfPageRendererModule(private val reactContext: ReactApplicationContext) : NativePdfPageRendererSpec(reactContext) {
    // pdfium isn't thread-safe, so pages render one at a time, off the JS thread.
    private val executor = Executors.newSingleThreadExecutor()

    override fun getName() = NAME

    // Draws the PDF's first page as a PNG next to the PDF, `width` dp wide at the screen's
    // density, and resolves with its file URI, size in dp and the page count.
    override fun renderFirstPage(path: String, width: Double, promise: Promise) {
        executor.execute {
            try {
                promise.resolve(render(path, width))
            } catch (e: PasswordRequiredException) {
                promise.reject("PASSWORD_REQUIRED", "The PDF is password-protected.", e)
            } catch (e: InvalidPasswordException) {
                promise.reject("PASSWORD_REQUIRED", "The PDF is password-protected.", e)
            } catch (e: Exception) {
                promise.reject("RENDER_FAILED", e.message ?: "The page could not be drawn.", e)
            } catch (e: OutOfMemoryError) {
                // An Error, not an Exception: without this the promise never settles.
                promise.reject("RENDER_FAILED", "Not enough memory to draw the page.", e)
            }
        }
    }

    private fun render(path: String, width: Double) = PdfBridge.open(path, null).let { pdf ->
        try {
            val (pageWidth, pageHeight) = pdf.getPageSize(0)
            require(pageWidth > 0 && pageHeight > 0 && width > 0) { "The page has no size." }

            // Capped in both directions, so a very wide or very tall page can't exhaust memory.
            val density = reactContext.resources.displayMetrics.density
            val scale = min(min((width * density).toFloat(), MAX_PIXEL_WIDTH.toFloat()) / pageWidth, MAX_PIXEL_HEIGHT / pageHeight)
            val pixelWidth = (pageWidth * scale).roundToInt()
            val pixelHeight = (pageHeight * scale).roundToInt()

            val file = outputFile(path, pixelWidth)
            val bitmap = Bitmap.createBitmap(pixelWidth, pixelHeight, Bitmap.Config.ARGB_8888)
            try {
                // pdfium draws only the page's content, so start from a white page.
                bitmap.eraseColor(Color.WHITE)
                check(pdf.renderPageToBitmap(0, bitmap, scale)) { "The page could not be drawn." }

                // Written aside and renamed, so a preview showing this file never reads a partial PNG.
                val temp = File(file.parentFile, "${file.name}.tmp")
                try {
                    val written = FileOutputStream(temp).use { bitmap.compress(Bitmap.CompressFormat.PNG, 100, it) }
                    check(written && temp.renameTo(file)) { "The page could not be saved." }
                } finally {
                    temp.delete()
                }
            } finally {
                bitmap.recycle()
            }

            Arguments.createMap().apply {
                putString("uri", Uri.fromFile(file).toString())
                putDouble("width", (pixelWidth / density).toDouble())
                putDouble("height", (pixelHeight / density).toDouble())
                putInt("pageCount", pdf.getPageCount())
            }
        } finally {
            pdf.close()
        }
    }

    // Saved next to the PDF, so whatever clears the PDF's folder clears the page too. One file
    // per PDF and width, so drawing the same page again replaces it.
    private fun outputFile(path: String, pixelWidth: Int): File {
        val pdf = File(path)
        return File(pdf.parentFile, "${pdf.nameWithoutExtension}-page1-$pixelWidth.png")
    }

    override fun invalidate() {
        executor.shutdown()
        super.invalidate()
    }

    companion object {
        const val NAME = "PdfPageRenderer"

        // Caps the image's width and height in pixels: at most 2048 x 4096, about 32 MB.
        private const val MAX_PIXEL_WIDTH = 2048
        private const val MAX_PIXEL_HEIGHT = 4096
    }
}
