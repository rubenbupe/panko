package com.panko.sync

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class LocalNetworkTest {
    @Test fun detectsLanHosts() {
        assertTrue(LocalNetwork.isLocalUrl("http://192.168.1.40:8080"))
        assertTrue(LocalNetwork.isLocalUrl("http://10.0.2.2:8080"))
        assertTrue(LocalNetwork.isLocalUrl("http://nas.local:8080"))
        assertTrue(LocalNetwork.isLocalUrl("http://172.20.1.5"))
        assertFalse(LocalNetwork.isLocalUrl("https://panko.example.com"))
        assertFalse(LocalNetwork.isLocalUrl("https://8.8.8.8"))
    }
}
