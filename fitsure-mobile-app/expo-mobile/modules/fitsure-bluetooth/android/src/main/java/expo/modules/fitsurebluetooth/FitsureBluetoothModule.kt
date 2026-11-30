package expo.modules.fitsurebluetooth

import android.annotation.SuppressLint
import android.bluetooth.BluetoothAdapter
import android.bluetooth.BluetoothDevice
import android.bluetooth.BluetoothManager
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.os.Build
import expo.modules.kotlin.Promise
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class FitsureBluetoothModule : Module() {
  private var receiver: BroadcastReceiver? = null

  private fun adapter(): BluetoothAdapter? {
    val ctx = appContext.reactContext ?: return null
    return (ctx.getSystemService(Context.BLUETOOTH_SERVICE) as? BluetoothManager)?.adapter
  }

  @SuppressLint("MissingPermission")
  private fun describe(d: BluetoothDevice, rssi: Int? = null): Map<String, Any?> = mapOf(
    "id" to d.address,
    "name" to (try { d.name } catch (e: SecurityException) { null }),
    "major" to (try { d.bluetoothClass?.majorDeviceClass } catch (e: SecurityException) { null }),
    "rssi" to rssi
  )

  @SuppressLint("MissingPermission")
  private fun stop() {
    try { adapter()?.cancelDiscovery() } catch (e: SecurityException) {}
    receiver?.let { try { appContext.reactContext?.unregisterReceiver(it) } catch (e: Exception) {} }
    receiver = null
  }

  @SuppressLint("MissingPermission", "UnspecifiedRegisterReceiverFlag")
  override fun definition() = ModuleDefinition {
    Name("FitsureBluetooth")
    Events("onDevice", "onDone")

    // Devices saved in the phone's Bluetooth settings
    AsyncFunction("getBondedDevices") {
      val list = try { adapter()?.bondedDevices?.toList() ?: emptyList() } catch (e: SecurityException) { emptyList() }
      list.map { describe(it) }
    }

    // The same search the phone's own "Pair new device" screen runs (classic Bluetooth and low energy together)
    AsyncFunction("startDiscovery") {
      val ctx = appContext.reactContext ?: return@AsyncFunction false
      stop()
      val r = object : BroadcastReceiver() {
        override fun onReceive(c: Context, i: Intent) {
          when (i.action) {
            BluetoothDevice.ACTION_FOUND -> {
              val d: BluetoothDevice? = if (Build.VERSION.SDK_INT >= 33) i.getParcelableExtra(BluetoothDevice.EXTRA_DEVICE, BluetoothDevice::class.java) else @Suppress("DEPRECATION") i.getParcelableExtra(BluetoothDevice.EXTRA_DEVICE)
              val rssi = i.getShortExtra(BluetoothDevice.EXTRA_RSSI, Short.MIN_VALUE).toInt()
              if (d != null) sendEvent("onDevice", describe(d, if (rssi == Short.MIN_VALUE.toInt()) null else rssi))
            }
            BluetoothAdapter.ACTION_DISCOVERY_FINISHED -> sendEvent("onDone", mapOf("done" to true))
          }
        }
      }
      receiver = r
      val f = IntentFilter().apply { addAction(BluetoothDevice.ACTION_FOUND); addAction(BluetoothAdapter.ACTION_DISCOVERY_FINISHED) }
      if (Build.VERSION.SDK_INT >= 33) ctx.registerReceiver(r, f, Context.RECEIVER_EXPORTED) else ctx.registerReceiver(r, f)
      try { adapter()?.startDiscovery() ?: false } catch (e: SecurityException) { false }
    }

    // Pair with a device the way the phone's own screen does (Android shows its pairing question). Resolves "bonded" or "failed".
    AsyncFunction("pairDevice") { address: String, promise: Promise ->
      val ctx = appContext.reactContext
      val ad = adapter()
      if (ctx == null || ad == null) { promise.resolve("failed"); return@AsyncFunction }
      try {
        val dev = ad.getRemoteDevice(address)
        if (dev.bondState == BluetoothDevice.BOND_BONDED) { promise.resolve("bonded"); return@AsyncFunction }
        var done = false
        val handler = android.os.Handler(android.os.Looper.getMainLooper())
        lateinit var r: BroadcastReceiver
        val finish = { result: String ->
          if (!done) { done = true; try { ctx.unregisterReceiver(r) } catch (e: Exception) {}; promise.resolve(result) }
        }
        r = object : BroadcastReceiver() {
          override fun onReceive(c: Context, i: Intent) {
            val d: BluetoothDevice? = if (Build.VERSION.SDK_INT >= 33) i.getParcelableExtra(BluetoothDevice.EXTRA_DEVICE, BluetoothDevice::class.java) else @Suppress("DEPRECATION") i.getParcelableExtra(BluetoothDevice.EXTRA_DEVICE)
            if (d?.address != address) return
            when (i.getIntExtra(BluetoothDevice.EXTRA_BOND_STATE, BluetoothDevice.ERROR)) {
              BluetoothDevice.BOND_BONDED -> finish("bonded")
              BluetoothDevice.BOND_NONE -> finish("failed")
            }
          }
        }
        val f = IntentFilter(BluetoothDevice.ACTION_BOND_STATE_CHANGED)
        if (Build.VERSION.SDK_INT >= 33) ctx.registerReceiver(r, f, Context.RECEIVER_EXPORTED) else ctx.registerReceiver(r, f)
        handler.postDelayed({ finish("failed") }, 45000)
        try { ad.cancelDiscovery() } catch (e: SecurityException) {}
        if (!dev.createBond()) finish("failed")
      } catch (e: Exception) { promise.resolve("failed") }
    }

    // Save a file into the phone's Downloads folder (no storage permission needed). Returns the file's address.
    AsyncFunction("saveToDownloads") { filename: String, base64: String, mime: String ->
      val ctx = appContext.reactContext ?: throw Exception("No context")
      val bytes = android.util.Base64.decode(base64, android.util.Base64.DEFAULT)
      val values = android.content.ContentValues().apply {
        put(android.provider.MediaStore.Downloads.DISPLAY_NAME, filename)
        put(android.provider.MediaStore.Downloads.MIME_TYPE, mime)
        put(android.provider.MediaStore.Downloads.RELATIVE_PATH, android.os.Environment.DIRECTORY_DOWNLOADS)
      }
      val uri = ctx.contentResolver.insert(android.provider.MediaStore.Downloads.EXTERNAL_CONTENT_URI, values) ?: throw Exception("Could not create the file")
      ctx.contentResolver.openOutputStream(uri)?.use { it.write(bytes) } ?: throw Exception("Could not write the file")
      uri.toString()
    }

    AsyncFunction("stopDiscovery") { stop() }
    OnDestroy { stop() }
  }
}
