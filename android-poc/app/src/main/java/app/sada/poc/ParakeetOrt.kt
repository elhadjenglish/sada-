package app.sada.poc

import ai.onnxruntime.OnnxTensor
import ai.onnxruntime.OrtEnvironment
import ai.onnxruntime.OrtSession
import java.io.Closeable
import java.io.File
import java.nio.FloatBuffer
import java.nio.LongBuffer

/**
 * Runs the speech-pack model (Parakeet TDT-CTC 110M, int8) directly with ONNX Runtime, to get its full output: the
 * log-probability of every sub-word token in every 80 ms frame. sherpa-onnx returns only the final text, which is not
 * enough to tell "three" from "tree" by the sounds (see ParakeetScorer).
 * The APK contains ONE ONNX Runtime library (sherpa-onnx's); this uses it through ONNX Runtime's Java binding.
 */
class ParakeetOrt(modelFile: File, tokensFile: File, threads: Int = 2) : Closeable {
    private val env: OrtEnvironment = OrtEnvironment.getEnvironment()
    private val session: OrtSession = env.createSession(modelFile.absolutePath, OrtSession.SessionOptions().apply {
        setIntraOpNumThreads(threads)
    })
    val scorer = ParakeetScorer(ParakeetScorer.parseTokens(tokensFile.readLines()))

    /** The model's output for 16 kHz samples: [frames][1025] log-probabilities. */
    fun logprobs(samples: FloatArray): Array<FloatArray> {
        val (feats, frames) = ParakeetFeatures.compute(samples)
        OnnxTensor.createTensor(env, FloatBuffer.wrap(feats), longArrayOf(1, ParakeetFeatures.MELS.toLong(), frames.toLong())).use { audio ->
            OnnxTensor.createTensor(env, LongBuffer.wrap(longArrayOf(frames.toLong())), longArrayOf(1)).use { len ->
                session.run(mapOf("audio_signal" to audio, "length" to len)).use { r ->
                    @Suppress("UNCHECKED_CAST")
                    return (r.get(0).value as Array<Array<FloatArray>>)[0]
                }
            }
        }
    }

    override fun close() { session.close() }
}
