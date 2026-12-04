package expo.modules.cameraruntime

import java.nio.ByteBuffer

internal data class Yuv420Plane(
  val buffer: ByteBuffer,
  val rowStride: Int,
  val pixelStride: Int,
)

internal data class Nv21Frame(val data: ByteArray, val width: Int, val height: Int)

internal fun copyYuv420ToNv21(
  sourceWidth: Int,
  sourceHeight: Int,
  rotationDegrees: Int,
  yPlane: Yuv420Plane,
  uPlane: Yuv420Plane,
  vPlane: Yuv420Plane,
): Nv21Frame {
  require(sourceWidth > 0 && sourceHeight > 0 && sourceWidth % 2 == 0 && sourceHeight % 2 == 0) {
    "Camera YUV frames must have positive, even dimensions."
  }
  val rotation = ((rotationDegrees % 360) + 360) % 360
  require(rotation == 0 || rotation == 90 || rotation == 180 || rotation == 270) {
    "Camera rotation must be a multiple of 90 degrees."
  }
  requireValidPlane(yPlane, sourceWidth, "Y")
  requireValidPlane(uPlane, sourceWidth / 2, "U")
  requireValidPlane(vPlane, sourceWidth / 2, "V")

  val outputWidth = if (rotation == 90 || rotation == 270) sourceHeight else sourceWidth
  val outputHeight = if (rotation == 90 || rotation == 270) sourceWidth else sourceHeight
  val outputLumaSize = outputWidth * outputHeight
  val output = ByteArray(outputLumaSize * 3 / 2)

  copyRotatedPlane(
    plane = yPlane,
    sourceWidth = sourceWidth,
    sourceHeight = sourceHeight,
    output = output,
    outputOffset = 0,
    outputWidth = outputWidth,
    rotation = rotation,
  )
  copyRotatedChroma(
    uPlane = uPlane,
    vPlane = vPlane,
    sourceWidth = sourceWidth / 2,
    sourceHeight = sourceHeight / 2,
    output = output,
    outputOffset = outputLumaSize,
    outputWidth = outputWidth / 2,
    rotation = rotation,
  )

  return Nv21Frame(output, outputWidth, outputHeight)
}

private fun copyRotatedPlane(
  plane: Yuv420Plane,
  sourceWidth: Int,
  sourceHeight: Int,
  output: ByteArray,
  outputOffset: Int,
  outputWidth: Int,
  rotation: Int,
) {
  val rowBytes = requiredRowBytes(sourceWidth, plane.pixelStride)
  val rowScratch = ByteArray(rowBytes)
  val reader = plane.buffer.duplicate()
  val basePosition = plane.buffer.position()

  for (row in 0 until sourceHeight) {
    readPlaneRow(reader, plane, basePosition, row, rowBytes, rowScratch)
    when (rotation) {
      0 -> {
        val destinationRowOffset = outputOffset + row * outputWidth
        if (plane.pixelStride == 1) {
          System.arraycopy(rowScratch, 0, output, destinationRowOffset, sourceWidth)
        } else {
          for (column in 0 until sourceWidth) {
            output[destinationRowOffset + column] = rowScratch[column * plane.pixelStride]
          }
        }
      }
      90 -> for (column in 0 until sourceWidth) {
        val destination = outputOffset + column * outputWidth + (sourceHeight - 1 - row)
        output[destination] = rowScratch[column * plane.pixelStride]
      }
      180 -> {
        val destinationRowOffset = outputOffset + (sourceHeight - 1 - row) * outputWidth
        for (column in 0 until sourceWidth) {
          output[destinationRowOffset + (sourceWidth - 1 - column)] =
            rowScratch[column * plane.pixelStride]
        }
      }
      270 -> for (column in 0 until sourceWidth) {
        val destination = outputOffset + (sourceWidth - 1 - column) * outputWidth + row
        output[destination] = rowScratch[column * plane.pixelStride]
      }
    }
  }
}

private fun copyRotatedChroma(
  uPlane: Yuv420Plane,
  vPlane: Yuv420Plane,
  sourceWidth: Int,
  sourceHeight: Int,
  output: ByteArray,
  outputOffset: Int,
  outputWidth: Int,
  rotation: Int,
) {
  val uRowBytes = requiredRowBytes(sourceWidth, uPlane.pixelStride)
  val vRowBytes = requiredRowBytes(sourceWidth, vPlane.pixelStride)
  val uRow = ByteArray(uRowBytes)
  val vRow = ByteArray(vRowBytes)
  val uReader = uPlane.buffer.duplicate()
  val vReader = vPlane.buffer.duplicate()
  val uBasePosition = uPlane.buffer.position()
  val vBasePosition = vPlane.buffer.position()

  for (row in 0 until sourceHeight) {
    readPlaneRow(uReader, uPlane, uBasePosition, row, uRowBytes, uRow)
    readPlaneRow(vReader, vPlane, vBasePosition, row, vRowBytes, vRow)
    when (rotation) {
      0 -> {
        val destinationRowOffset = outputOffset + row * outputWidth * 2
        for (column in 0 until sourceWidth) {
          val destination = destinationRowOffset + column * 2
          output[destination] = vRow[column * vPlane.pixelStride]
          output[destination + 1] = uRow[column * uPlane.pixelStride]
        }
      }
      90 -> for (column in 0 until sourceWidth) {
        val destinationCell = column * outputWidth + (sourceHeight - 1 - row)
        val destination = outputOffset + destinationCell * 2
        output[destination] = vRow[column * vPlane.pixelStride]
        output[destination + 1] = uRow[column * uPlane.pixelStride]
      }
      180 -> {
        val destinationRowOffset = outputOffset + (sourceHeight - 1 - row) * outputWidth * 2
        for (column in 0 until sourceWidth) {
          val destination = destinationRowOffset + (sourceWidth - 1 - column) * 2
          output[destination] = vRow[column * vPlane.pixelStride]
          output[destination + 1] = uRow[column * uPlane.pixelStride]
        }
      }
      270 -> for (column in 0 until sourceWidth) {
        val destinationCell = (sourceWidth - 1 - column) * outputWidth + row
        val destination = outputOffset + destinationCell * 2
        output[destination] = vRow[column * vPlane.pixelStride]
        output[destination + 1] = uRow[column * uPlane.pixelStride]
      }
    }
  }
}

private fun requireValidPlane(plane: Yuv420Plane, sampleCount: Int, name: String) {
  require(plane.rowStride > 0 && plane.pixelStride > 0) { "Camera $name plane has invalid strides." }
  require(plane.rowStride >= requiredRowBytes(sampleCount, plane.pixelStride)) {
    "Camera $name plane row stride is shorter than its pixel data."
  }
}

private fun requiredRowBytes(sampleCount: Int, pixelStride: Int): Int =
  (sampleCount - 1) * pixelStride + 1

private fun readPlaneRow(
  reader: ByteBuffer,
  plane: Yuv420Plane,
  basePosition: Int,
  row: Int,
  rowBytes: Int,
  destination: ByteArray,
) {
  val rowStart = basePosition + row * plane.rowStride
  require(rowStart >= 0 && rowStart + rowBytes <= reader.limit()) {
    "Camera YUV plane does not contain the complete row."
  }
  reader.position(rowStart)
  reader.get(destination, 0, rowBytes)
}
