package com.mattermost.helpers

import android.app.Application
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import java.security.KeyPair
import java.security.KeyPairGenerator
import java.security.PrivateKey
import java.security.Signature
import java.security.spec.ECGenParameterSpec
import java.util.Base64

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], application = Application::class)
class CustomPushNotificationHelperSignatureTest {
    private val ackId = "k3x9m1q7ybg8dnr5wz4t6fhacp"
    private val deviceToken = "dQw4w9WgXcQ:APA91bHun4MxP5egoKMwt2KZFBaFUH-1RYqx_vL8nT3zJc0aKd9sYpWm2oXe7uBiQhCfN6rVtG4ZlSjE5yDkAqUoMw"

    private fun generateKeyPair(curve: String): KeyPair =
        KeyPairGenerator.getInstance("EC").apply { initialize(ECGenParameterSpec(curve)) }.generateKeyPair()

    private fun base64Url(bytes: ByteArray): String =
        Base64.getUrlEncoder().withoutPadding().encodeToString(bytes)

    private fun spki(keyPair: KeyPair): String = Base64.getEncoder().encodeToString(keyPair.public.encoded)

    private fun token(alg: String, javaSigAlg: String, privateKey: PrivateKey, deviceId: String = deviceToken): String {
        val header = base64Url("""{"alg":"$alg"}""".toByteArray())
        val claims = base64Url("""{"ack_id":"$ackId","device_id":"$deviceId"}""".toByteArray())
        val signingInput = "$header.$claims"
        val signature = Signature.getInstance(javaSigAlg).run {
            initSign(privateKey)
            update(signingInput.toByteArray())
            sign()
        }
        return "$signingInput.${base64Url(signature)}"
    }

    @Test
    fun acceptsES256TokenSignedWithP256Key() {
        val keyPair = generateKeyPair("secp256r1")
        val jwt = token("ES256", "SHA256withECDSAinP1363Format", keyPair.private)
        assertTrue(CustomPushNotificationHelper.verifyJwt(jwt, ackId, spki(keyPair), deviceToken))
    }

    @Test
    fun acceptsES384TokenSignedWithP384Key() {
        val keyPair = generateKeyPair("secp384r1")
        val jwt = token("ES384", "SHA384withECDSAinP1363Format", keyPair.private)
        assertTrue(CustomPushNotificationHelper.verifyJwt(jwt, ackId, spki(keyPair), deviceToken))
    }

    @Test
    fun rejectsTokenLabelledES384WhenStoredKeyIsP256() {
        val keyPair = generateKeyPair("secp256r1")
        val jwt = token("ES384", "SHA384withECDSAinP1363Format", keyPair.private)
        assertFalse(CustomPushNotificationHelper.verifyJwt(jwt, ackId, spki(keyPair), deviceToken))
    }

    @Test
    fun rejectsTokenLabelledES256WhenStoredKeyIsP384() {
        val keyPair = generateKeyPair("secp384r1")
        val jwt = token("ES256", "SHA256withECDSAinP1363Format", keyPair.private)
        assertFalse(CustomPushNotificationHelper.verifyJwt(jwt, ackId, spki(keyPair), deviceToken))
    }

    @Test
    fun rejectsES512TokenSignedWithP521Key() {
        val keyPair = generateKeyPair("secp521r1")
        val jwt = token("ES512", "SHA512withECDSAinP1363Format", keyPair.private)
        assertFalse(CustomPushNotificationHelper.verifyJwt(jwt, ackId, spki(keyPair), deviceToken))
    }

    @Test
    fun rejectsTokenWhoseDeviceIdDiffersFromStoredToken() {
        val keyPair = generateKeyPair("secp384r1")
        val jwt = token("ES384", "SHA384withECDSAinP1363Format", keyPair.private, deviceId = "eXr2nTq8LpA:APA91bFz0vKc3mYhD7sUwJ1aGoE9tRiXn5BqCkP4lZyMdVf6HgNjS8WuOe2TxAb")
        assertFalse(CustomPushNotificationHelper.verifyJwt(jwt, ackId, spki(keyPair), deviceToken))
    }
}
