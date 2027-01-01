"""Builds an ONNX file from the realesr-general-x4v3 weights (BSD-3) without PyTorch; denoising strength 50%."""
import io, pickle, sys, zipfile
import numpy as np, onnx
from onnx import helper as h, numpy_helper as nh, TensorProto as T

def load(path):
    z = zipfile.ZipFile(path); root = z.namelist()[0].split('/')[0]
    class S:  # weights only: never executes code from the pickle
        pass
    def rebuild(storage, offset, size, stride, *a):
        n = int(np.prod(size)); return storage[offset:offset + n].reshape(size).astype(np.float32)
    class U(pickle.Unpickler):
        def find_class(self, m, n):
            if n == '_rebuild_tensor_v2': return rebuild
            if n == 'OrderedDict': return __import__('collections').OrderedDict
            if n.endswith('Storage'): return {'FloatStorage': np.float32, 'HalfStorage': np.float16}[n]
            raise ValueError(m + n)
        def persistent_load(self, p):
            return np.frombuffer(z.read(f'{root}/data/{p[2]}'), dtype=p[1])
    d = U(io.BytesIO(z.read(f'{root}/data.pkl'))).load()
    return d.get('params', d)

a, b = load(sys.argv[1]), load(sys.argv[2])
w = {k: 0.5 * a[k] + 0.5 * b[k] for k in a}
nodes, init, x = [], [], 'input'
n = max(int(k.split('.')[1]) for k in w) + 1
for i in range(n):
    p = f'body.{i}.'
    y = f'x{i}'
    if p + 'bias' in w:
        init += [nh.from_array(w[p + 'weight'], p + 'w'), nh.from_array(w[p + 'bias'], p + 'b')]
        nodes.append(h.make_node('Conv', [x, p + 'w', p + 'b'], [y], kernel_shape=[3, 3], pads=[1, 1, 1, 1]))
    else:
        init.append(nh.from_array(w[p + 'weight'].reshape(-1, 1, 1), p + 's'))
        nodes.append(h.make_node('PRelu', [x, p + 's'], [y]))
    x = y
nodes.append(h.make_node('DepthToSpace', [x], ['up'], blocksize=4, mode='CRD'))
init.append(nh.from_array(np.array([1, 1, 4, 4], np.float32), 'scales'))
nodes.append(h.make_node('Resize', ['input', '', 'scales'], ['near'], mode='nearest', coordinate_transformation_mode='asymmetric', nearest_mode='floor'))
nodes.append(h.make_node('Add', ['up', 'near'], ['output']))
g = h.make_graph(nodes, 'x4v3', [h.make_tensor_value_info('input', T.FLOAT, [1, 3, None, None])], [h.make_tensor_value_info('output', T.FLOAT, [1, 3, None, None])], init)
m = h.make_model(g, opset_imports=[h.make_opsetid('', 17)], ir_version=8)
onnx.checker.check_model(m); onnx.save(m, sys.argv[3]); print(n, 'layers')
