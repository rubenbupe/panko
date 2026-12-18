package com.panko.data

import java.util.UUID

internal fun newId(): String = UUID.randomUUID().toString().lowercase()
internal fun now(): Long = System.currentTimeMillis()
