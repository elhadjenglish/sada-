"""Builds the accuracy pack's model file: facebook/wav2vec2-lv-60-espeak-cv-ft (Apache-2.0), ONNX export by
onnx-community (Apache-2.0) at a pinned revision, with only the transformer's MatMul layers compressed to int8
(per-channel weights). The first sound layers (Conv) stay float: the onnx-community int8 file's ConvInteger layers do not
load on ONNX Runtime 1.23.2 (the phone's), and its uint8 file loses accuracy.
usage: python build-accuracy-model.py model.onnx (the fp32 export) out.onnx
The result must equal the SHA-256 pinned in AccuracyPackCore.kt; the workflow checks this before publishing."""
import sys
from onnxruntime.quantization import quantize_dynamic, QuantType
src, out = sys.argv[1], sys.argv[2]
quantize_dynamic(src, out, weight_type=QuantType.QInt8, op_types_to_quantize=['MatMul'], per_channel=True)
