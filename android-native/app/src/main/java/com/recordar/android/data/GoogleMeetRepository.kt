package com.recordar.android.data

import com.recordar.android.model.MeetCallInfo
import com.recordar.android.model.MeetParticipant
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.OkHttpClient
import okhttp3.Request
import org.json.JSONObject
import java.net.URLEncoder
import java.time.Instant
import java.time.temporal.ChronoUnit

/**
 * Fetches active/upcoming Google Meet calls and participant rosters directly from
 * Google Meet REST API v2 and Google Calendar API v3 using an in-memory OAuth access token.
 */
class GoogleMeetRepository {
    private val client = OkHttpClient()

    @Volatile
    private var cachedToken: String? = null

    fun setAccessToken(token: String?) {
        cachedToken = token
    }

    fun getAccessToken(): String? = cachedToken

    fun extractMeetCode(input: String): String? {
        val trimmed = input.trim()
        val urlMatch = Regex("meet\\.google\\.com/([a-z]{3}-[a-z]{4}-[a-z]{3})", RegexOption.IGNORE_CASE)
            .find(trimmed)
        if (urlMatch != null) return urlMatch.groupValues[1].lowercase()
        val codeMatch = Regex("^([a-z]{3}-[a-z]{4}-[a-z]{3})$", RegexOption.IGNORE_CASE).find(trimmed)
        if (codeMatch != null) return codeMatch.groupValues[1].lowercase()
        return null
    }

    suspend fun fetchDashboard(accessToken: String): List<MeetCallInfo> = withContext(Dispatchers.IO) {
        val merged = linkedMapOf<String, MeetCallInfo>()

        // 1. Calendar upcoming & active meetings containing Meet links
        runCatching { fetchCalendarCalls(accessToken) }.getOrDefault(emptyList()).forEach { call ->
            merged[call.meetingCode] = call
        }

        // 2. Active & recent Google Meet conference records + live participants
        runCatching {
            val body = getJson("https://meet.googleapis.com/v2/conferenceRecords?pageSize=6", accessToken)
            val records = body.optJSONArray("conferenceRecords") ?: return@runCatching
            for (i in 0 until records.length()) {
                val rec = records.optJSONObject(i) ?: continue
                val recName = rec.optString("name")
                val spacePath = rec.optString("space")
                val space = if (spacePath.isNotBlank()) {
                    runCatching { getJson("https://meet.googleapis.com/v2/$spacePath", accessToken) }.getOrNull()
                } else null

                val code = extractMeetCode(space?.optString("meetingCode").orEmpty())
                    ?: extractMeetCode(space?.optString("meetingUri").orEmpty())
                    ?: continue
                val participants = if (recName.isNotBlank()) {
                    runCatching { fetchLiveParticipants(accessToken, recName) }.getOrDefault(emptyList())
                } else emptyList()

                val isLive = rec.optString("endTime").isBlank()
                val existing = merged[code]
                if (existing != null) {
                    merged[code] = existing.copy(
                        conferenceRecordName = recName.ifBlank { existing.conferenceRecordName },
                        status = if (isLive) "live" else existing.status,
                        participants = dedupeParticipants(participants + existing.participants),
                    )
                } else {
                    merged[code] = MeetCallInfo(
                        id = recName.ifBlank { "meet_$code" },
                        title = "Google Meet · $code",
                        meetingCode = code,
                        meetingUri = space?.optString("meetingUri").orEmpty().ifBlank { "https://meet.google.com/$code" },
                        conferenceRecordName = recName.ifBlank { null },
                        status = if (isLive) "live" else "recent",
                        startTime = rec.optString("startTime").ifBlank { null },
                        participants = participants,
                    )
                }
            }
        }

        merged.values.sortedBy {
            when (it.status) {
                "live" -> 0
                "upcoming" -> 1
                else -> 2
            }
        }
    }

    suspend fun lookupByCode(accessToken: String, input: String): MeetCallInfo = withContext(Dispatchers.IO) {
        val code = extractMeetCode(input)
            ?: throw IllegalArgumentException("Enter a valid Meet link or code (abc-defg-hij).")

        val space = runCatching {
            getJson("https://meet.googleapis.com/v2/spaces/$code", accessToken)
        }.getOrNull()

        val activeRec = space?.optJSONObject("activeConference")?.optString("conferenceRecord")
        val liveParticipants = if (!activeRec.isNullOrBlank()) {
            runCatching { fetchLiveParticipants(accessToken, activeRec) }.getOrDefault(emptyList())
        } else emptyList()

        MeetCallInfo(
            id = activeRec ?: "meet_$code",
            title = "Google Meet · $code",
            meetingCode = code,
            meetingUri = space?.optString("meetingUri").orEmpty().ifBlank { "https://meet.google.com/$code" },
            conferenceRecordName = activeRec,
            status = if (!activeRec.isNullOrBlank()) "live" else "upcoming",
            participants = liveParticipants,
        )
    }

    private fun fetchCalendarCalls(accessToken: String): List<MeetCallInfo> {
        val now = Instant.now()
        val timeMin = URLEncoder.encode(now.minus(6, ChronoUnit.HOURS).toString(), "UTF-8")
        val timeMax = URLEncoder.encode(now.plus(48, ChronoUnit.HOURS).toString(), "UTF-8")
        val url = "https://www.googleapis.com/calendar/v3/calendars/primary/events" +
            "?timeMin=$timeMin&timeMax=$timeMax&singleEvents=true&orderBy=startTime&maxResults=20"
        val json = getJson(url, accessToken)
        val items = json.optJSONArray("items") ?: return emptyList()
        val result = mutableListOf<MeetCallInfo>()

        for (i in 0 until items.length()) {
            val ev = items.optJSONObject(i) ?: continue
            val uri = ev.optString("hangoutLink").ifBlank {
                val entryPoints = ev.optJSONObject("conferenceData")?.optJSONArray("entryPoints")
                var found = ""
                if (entryPoints != null) {
                    for (j in 0 until entryPoints.length()) {
                        val ep = entryPoints.optJSONObject(j)
                        if (ep?.optString("entryPointType") == "video") {
                            found = ep.optString("uri")
                            break
                        }
                    }
                }
                found
            }
            val code = extractMeetCode(uri) ?: continue
            val attendeesArr = ev.optJSONArray("attendees")
            val participants = mutableListOf<MeetParticipant>()
            if (attendeesArr != null) {
                for (j in 0 until attendeesArr.length()) {
                    val att = attendeesArr.optJSONObject(j) ?: continue
                    if (att.optBoolean("resource") || att.optString("responseStatus") == "declined") continue
                    val email = att.optString("email")
                    val name = att.optString("displayName").ifBlank { formatEmailName(email) }
                    if (name.isNotBlank()) {
                        participants.add(
                            MeetParticipant(
                                id = "cal_${i}_$j",
                                name = name,
                                email = email.ifBlank { null },
                                source = "calendar"
                            )
                        )
                    }
                }
            }
            result.add(
                MeetCallInfo(
                    id = ev.optString("id").ifBlank { "cal_$code" },
                    title = ev.optString("summary").ifBlank { "Google Meet · $code" },
                    meetingCode = code,
                    meetingUri = uri.ifBlank { "https://meet.google.com/$code" },
                    status = "upcoming",
                    startTime = ev.optJSONObject("start")?.optString("dateTime"),
                    participants = dedupeParticipants(participants),
                )
            )
        }
        return result
    }

    private fun fetchLiveParticipants(accessToken: String, conferenceRecordName: String): List<MeetParticipant> {
        val json = getJson(
            "https://meet.googleapis.com/v2/$conferenceRecordName/participants?pageSize=100",
            accessToken
        )
        val arr = json.optJSONArray("participants") ?: return emptyList()
        val list = mutableListOf<MeetParticipant>()
        for (i in 0 until arr.length()) {
            val p = arr.optJSONObject(i) ?: continue
            val display = p.optJSONObject("signedinUser")?.optString("displayName").orEmpty()
                .ifBlank { p.optJSONObject("anonymousUser")?.optString("displayName").orEmpty() }
                .ifBlank { p.optJSONObject("phoneUser")?.optString("displayName").orEmpty() }
            if (display.isNotBlank()) {
                list.add(
                    MeetParticipant(
                        id = p.optString("name").ifBlank { "meet_p_$i" },
                        name = display.trim(),
                        source = "meet_live",
                        isActive = p.optString("latestEndTime").isBlank(),
                    )
                )
            }
        }
        return dedupeParticipants(list)
    }

    private fun dedupeParticipants(list: List<MeetParticipant>): List<MeetParticipant> {
        val map = linkedMapOf<String, MeetParticipant>()
        list.forEach { p ->
            val key = p.name.trim().lowercase()
            if (key.isEmpty()) return@forEach
            val existing = map[key]
            if (existing == null || (p.source == "meet_live" && existing.source != "meet_live")) {
                map[key] = p
            }
        }
        return map.values.toList()
    }

    private fun formatEmailName(email: String): String {
        val local = email.substringBefore("@")
        return local.replace(Regex("[._+-]+"), " ")
            .replace(Regex("\\d+"), "")
            .trim()
            .split(Regex("\\s+"))
            .filter { it.isNotBlank() }
            .joinToString(" ") { part -> part.replaceFirstChar { it.uppercaseChar() } }
    }

    private fun getJson(url: String, accessToken: String): JSONObject {
        val req = Request.Builder()
            .url(url)
            .header("Authorization", "Bearer $accessToken")
            .header("Accept", "application/json")
            .build()
        client.newCall(req).execute().use { resp ->
            val raw = resp.body?.string().orEmpty()
            if (!resp.isSuccessful) {
                throw IllegalStateException("Google API ${resp.code}: ${raw.take(180)}")
            }
            return JSONObject(raw)
        }
    }

    companion object {
        val WORKSPACE_SCOPES = listOf(
            "https://www.googleapis.com/auth/meetings.space.readonly",
            "https://www.googleapis.com/auth/calendar.events.readonly",
        )
    }
}
