package com.jgexpenses

import android.content.res.Resources
import java.io.File
import javax.xml.parsers.DocumentBuilderFactory
import org.w3c.dom.Element

/** The text in `values/strings.xml`, as local tests run without Android's own resources. */
@Suppress("DEPRECATION")
object EnglishResources : Resources(null, null, null) {
    private val root = DocumentBuilderFactory.newInstance().newDocumentBuilder()
        .parse(File("src/main/res/values/strings.xml")).documentElement

    private fun Element.children(tag: String): List<Element> =
        getElementsByTagName(tag).let { found -> List(found.length) { found.item(it) as Element } }

    private fun names(type: Class<*>) = type.fields.associate { it.getInt(null) to it.name }

    private val strings = names(R.string::class.java).let { names ->
        val texts = root.children("string").associate { it.getAttribute("name") to it.textContent }
        names.mapValues { texts[it.value] }
    }

    private val plurals = names(R.plurals::class.java).let { names ->
        val texts = root.children("plurals").associate { plural ->
            val items = plural.children("item").associate { it.getAttribute("quantity") to it.textContent }
            plural.getAttribute("name") to items
        }
        names.mapValues { texts[it.value] }
    }

    override fun getString(id: Int): String = checkNotNull(strings[id])

    override fun getString(id: Int, vararg formatArgs: Any?): String = getString(id).format(*formatArgs)

    override fun getQuantityString(id: Int, quantity: Int, vararg formatArgs: Any?): String =
        checkNotNull(plurals[id]?.get(if (quantity == 1) "one" else "other")).format(*formatArgs)
}
