package com.recordar.android.util

import android.content.Context
import android.content.Intent
import androidx.core.content.FileProvider
import java.io.File

object ShareHelper {
    fun shareText(context: Context, subject: String, text: String, chooserTitle: String = "Share via") {
        val intent = Intent(Intent.ACTION_SEND).apply {
            type = "text/plain"
            putExtra(Intent.EXTRA_SUBJECT, subject)
            putExtra(Intent.EXTRA_TEXT, text)
        }
        context.startActivity(Intent.createChooser(intent, chooserTitle))
    }

    fun shareAudioFile(context: Context, audioFile: File, title: String, mimeType: String = "audio/*") {
        if (!audioFile.exists()) return
        val uri = FileProvider.getUriForFile(
            context,
            "${context.packageName}.fileprovider",
            audioFile,
        )
        val intent = Intent(Intent.ACTION_SEND).apply {
            type = mimeType
            clipData = android.content.ClipData.newRawUri(title, uri)
            putExtra(Intent.EXTRA_SUBJECT, title)
            putExtra(Intent.EXTRA_STREAM, uri)
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        }
        context.startActivity(Intent.createChooser(intent, "Share recording audio"))
    }

    fun shareMarkdownDocument(context: Context, title: String, markdownContent: String) {
        val exportDir = File(context.cacheDir, "exports").apply { mkdirs() }
        val safeName = title.replace(Regex("[^\\w\\u0590-\\u05FF\\- ]+"), "")
            .trim()
            .replace(Regex("\\s+"), "-")
            .take(48)
            .ifBlank { "recordar-notes" }
        val mdFile = File(exportDir, "$safeName.md")
        mdFile.writeText(markdownContent, Charsets.UTF_8)
        val uri = FileProvider.getUriForFile(
            context,
            "${context.packageName}.fileprovider",
            mdFile,
        )
        val intent = Intent(Intent.ACTION_SEND).apply {
            type = "text/markdown"
            putExtra(Intent.EXTRA_SUBJECT, title)
            putExtra(Intent.EXTRA_STREAM, uri)
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        }
        context.startActivity(Intent.createChooser(intent, "Share notes (.md)"))
    }
}
