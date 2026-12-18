package com.panko.data.db

import androidx.room3.ColumnTypeConverter
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.builtins.serializer
import kotlinx.serialization.json.Json

class Converters {
    private val listSerializer = ListSerializer(String.serializer())

    @ColumnTypeConverter
    fun fromStringList(value: List<String>): String = Json.encodeToString(listSerializer, value)

    @ColumnTypeConverter
    fun toStringList(value: String): List<String> =
        runCatching { Json.decodeFromString(listSerializer, value) }.getOrDefault(emptyList())
}
