package com.jgexpenses.model

import android.content.res.Resources
import com.jgexpenses.R

/** Your simplified debts here, optionally only those with one person. */
fun Group.debts(withUserId: String? = null): List<BreakdownLine> =
    me?.breakdown.orEmpty().filter { withUserId == null || it.otherUserId == withUserId }

/** The payment that settles [amountMinor] of a debt. */
fun Group.payment(line: BreakdownLine, amountMinor: Long): Payment {
    val mine = me?.userId.orEmpty()
    return if (line.direction == Impact.Debt) {
        Payment(mine, line.otherUserId, amountMinor)
    } else {
        Payment(line.otherUserId, mine, amountMinor)
    }
}

/** Set while other members may see another balance than you do. */
fun Group.unsyncedWarning(resources: Resources): String? {
    if (pendingCount == 0) return null
    val seen = Money.format(yourSyncedNetMinor, baseCurrency)
    return resources.getQuantityString(R.plurals.sync_others_see, pendingCount, pendingCount, seen)
}

fun Group.nameOf(resources: Resources, userId: String): String =
    members.find { it.userId == userId }?.name ?: resources.getString(R.string.member_former)

/** The full name, marked when it is yours. */
fun Member.markedName(resources: Resources): String =
    if (isMe) resources.getString(R.string.member_me, fullName) else fullName

object InviteLink {
    private val CODE = Regex("[A-Za-z0-9_-]+")

    /** The web app's page for joining with [code], which opens this app where it is installed. */
    fun url(code: String, origin: String) = "$origin/join/$code"

    /** The code in an invite link, or in the text itself. */
    fun code(text: String): String? {
        val trimmed = text.trim()
        val tail = trimmed.substringAfter("/join/", missingDelimiterValue = "")
        // Whatever the link was sent through may have added a query.
        val code = if ("/join/" in trimmed) tail.takeWhile { it !in "/?#" } else trimmed
        return code.takeIf(CODE::matches)
    }
}

/**
 * Pairs each Splitwise name with a member: full names first, then first names, then the last
 * unmatched pair. Unmatched names get null.
 */
fun suggestMembers(names: List<String>, members: List<Member>): List<String?> {
    fun words(name: String) = name.lowercase().split(Regex("\\s+")).filter { it.isNotEmpty() }
    val result = MutableList<String?>(names.size) { null }
    fun free() = members.filter { it.userId !in result }
    fun assign(matches: (List<String>, List<String>) -> Boolean) = names.forEachIndexed { index, name ->
        if (result[index] == null) {
            result[index] = free().filter { matches(words(name), words(it.fullName)) }.singleOrNull()?.userId
        }
    }
    assign { a, b -> a == b }
    assign { a, b -> a.isNotEmpty() && a.firstOrNull() == b.firstOrNull() }
    val left = free().singleOrNull()
    if (left != null && result.count { it == null } == 1) result[result.indexOf(null)] = left.userId
    return result
}
