import * as THREE from 'three';
import { OBJExporter } from 'three/addons/exporters/OBJExporter.js';

const OBJ_EXPORT_HEADER = '# Exported from Fighter Jet Open World';

/**
 * Checks whether any element in a BufferAttribute or InterleavedBufferAttribute
 * is non-finite (NaN, Infinity, or -Infinity).
 * @param {THREE.BufferAttribute|THREE.InterleavedBufferAttribute|undefined} attr
 * @returns {boolean}
 */
function hasNonFiniteValues(attr) {
  if (!attr || typeof attr.count !== 'number' || attr.count === 0) {
    return false;
  }

  if (attr.isInterleavedBufferAttribute) {
    const itemSize = attr.itemSize || 3;
    for (let i = 0; i < attr.count; i++) {
      if (itemSize >= 1 && !Number.isFinite(attr.getX(i))) return true;
      if (itemSize >= 2 && !Number.isFinite(attr.getY(i))) return true;
      if (itemSize >= 3 && !Number.isFinite(attr.getZ(i))) return true;
      if (itemSize >= 4 && !Number.isFinite(attr.getW(i))) return true;
    }
    return false;
  }

  const array = attr.array;
  if (!array) return false;

  const itemSize = attr.itemSize || 3;
  const activeLength = Math.min(array.length, attr.count * itemSize);
  for (let i = 0; i < activeLength; i++) {
    if (!Number.isFinite(array[i])) {
      return true;
    }
  }
  return false;
}

/**
 * Checks whether a 4x4 matrix contains any non-finite numbers.
 * @param {THREE.Matrix4|undefined} matrix
 * @returns {boolean}
 */
function hasNonFiniteMatrix(matrix) {
  if (!matrix || !matrix.elements) return false;
  const elements = matrix.elements;
  for (let i = 0; i < elements.length; i++) {
    if (!Number.isFinite(elements[i])) {
      return true;
    }
  }
  return false;
}

/**
 * Safely clones a Three.js object subtree for OBJ export without mutating the
 * source tree or copying heavy GPU geometry buffers, while filtering out nodes
 * marked `userData.excludeFromObj === true`.
 * @param {THREE.Object3D} node
 * @param {boolean} isRoot
 * @returns {THREE.Object3D|null}
 */
function cloneSubtreeForExport(node, isRoot = false, namingState = null) {
  if (!node) return null;
  if (!isRoot && node.userData?.excludeFromObj === true) {
    return null;
  }

  let cloned;
  if (node.isInstancedMesh) {
    cloned = new THREE.InstancedMesh(node.geometry, node.material, node.count);
    if (node.instanceMatrix) {
      cloned.instanceMatrix.copy(node.instanceMatrix);
    }
  } else if (node.isMesh) {
    const posCount = node.geometry?.attributes?.position?.count || 0;
    cloned = posCount > 0 ? new THREE.Mesh(node.geometry, node.material) : new THREE.Group();
  } else if (node.isLine) {
    cloned = new THREE.Line(node.geometry, node.material);
  } else if (node.isPoints) {
    cloned = new THREE.Points(node.geometry, node.material);
  } else {
    cloned = new THREE.Group();
  }

  const sanitizedName =
    typeof node.name === 'string' ? node.name.replace(/[\r\n]+/g, '_').trim() : '';
  if (sanitizedName.length > 0) {
    cloned.name = sanitizedName;
  } else if (node.isMesh && namingState) {
    namingState.unnamedMeshCount += 1;
    cloned.name = `${namingState.prefix}_Mesh_${namingState.unnamedMeshCount}`;
  }

  cloned.visible = node.visible;

  if (node.matrixAutoUpdate === false) {
    node.matrix.decompose(cloned.position, cloned.quaternion, cloned.scale);
  } else {
    cloned.position.copy(node.position);
    cloned.quaternion.copy(node.quaternion);
    cloned.scale.copy(node.scale);
  }

  if (Array.isArray(node.children) && node.children.length > 0) {
    for (let i = 0; i < node.children.length; i++) {
      const childClone = cloneSubtreeForExport(node.children[i], false, namingState);
      if (childClone) {
        cloned.add(childClone);
      }
    }
  }

  return cloned;
}

/**
 * Checks whether generated OBJ text contains at least one vertex (`v `)
 * and one face (`f `) record.
 * @param {string} objText
 * @returns {boolean}
 */
function hasValidObjRecords(objText) {
  if (typeof objText !== 'string' || objText.trim().length === 0) {
    return false;
  }
  const hasVertex =
    objText.startsWith('v ') ||
    objText.includes('\nv ') ||
    /(?:^|\r?\n)v\s+/.test(objText);
  const hasFace =
    objText.startsWith('f ') ||
    objText.includes('\nf ') ||
    /(?:^|\r?\n)f\s+/.test(objText);
  return hasVertex && hasFace;
}

/**
 * Inspects a Three.js Object3D/Group hierarchy and summarizes geometry stats
 * and export readiness.
 * @param {THREE.Object3D} rootGroup
 * @returns {{
 *   objectCount: number,
 *   meshCount: number,
 *   vertexCount: number,
 *   triangleCount: number,
 *   hasInstancedMesh: boolean,
 *   hasNaN: boolean
 * }}
 */
export function inspectExportGroup(rootGroup) {
  if (
    !rootGroup ||
    typeof rootGroup.updateMatrixWorld !== 'function' ||
    typeof rootGroup.traverse !== 'function'
  ) {
    throw new TypeError('inspectExportGroup requires a valid Three.js Object3D or Group.');
  }

  if (rootGroup.parent) {
    rootGroup.parent.updateWorldMatrix(true, false);
  }
  rootGroup.updateMatrixWorld(true);

  let objectCount = 0;
  let meshCount = 0;
  let vertexCount = 0;
  let triangleCount = 0;
  let hasInstancedMesh = false;
  let hasNaN = false;

  rootGroup.traverse((obj) => {
    objectCount += 1;

    if (!hasNaN && hasNonFiniteMatrix(obj.matrixWorld)) {
      hasNaN = true;
    }

    if (obj.isInstancedMesh) {
      hasInstancedMesh = true;
    }

    if (obj.isMesh) {
      meshCount += 1;
      const geometry = obj.geometry;
      const posAttr = geometry?.attributes?.position;
      const normalAttr = geometry?.attributes?.normal;

      if (posAttr) {
        const count = posAttr.count || 0;
        vertexCount += count;

        if (geometry.index) {
          triangleCount += Math.floor(geometry.index.count / 3);
        } else {
          triangleCount += Math.floor(count / 3);
        }

        if (!hasNaN && hasNonFiniteValues(posAttr)) {
          hasNaN = true;
        }
      }

      if (!hasNaN && normalAttr && hasNonFiniteValues(normalAttr)) {
        hasNaN = true;
      }
    }
  });

  return {
    objectCount,
    meshCount,
    vertexCount,
    triangleCount,
    hasInstancedMesh,
    hasNaN,
  };
}

/**
 * Generates Wavefront OBJ text from a Three.js Group/Object3D without mutating
 * the caller's scene transforms.
 * @param {THREE.Object3D} rootGroup
 * @param {Object} [options]
 * @param {string} [options.modelName='threejs_export']
 * @param {boolean} [options.centerAtOrigin=false]
 * @param {boolean} [options.resetRootTransform=true]
 * @param {number} [options.scale=1]
 * @returns {{
 *   objText: string,
 *   stats: {
 *     objectCount: number,
 *     meshCount: number,
 *     vertexCount: number,
 *     triangleCount: number,
 *     hasInstancedMesh: boolean,
 *     hasNaN: boolean,
 *     byteSize: number,
 *     durationMs: number,
 *     modelName: string
 *   }
 * }}
 */
export function generateObjText(rootGroup, options = {}) {
  if (
    !rootGroup ||
    typeof rootGroup.updateMatrixWorld !== 'function' ||
    typeof rootGroup.traverse !== 'function'
  ) {
    throw new TypeError('generateObjText requires a valid Three.js Object3D or Group.');
  }

  const {
    modelName = 'threejs_export',
    centerAtOrigin = false,
    resetRootTransform = true,
    scale = 1,
  } = options;

  if (typeof scale !== 'number' || !Number.isFinite(scale) || scale <= 0) {
    throw new RangeError(`Invalid export scale (${scale}); expected a finite positive number.`);
  }

  const safeModelName =
    String(modelName || 'threejs_export')
      .replace(/[\r\n]+/g, ' ')
      .trim() || 'threejs_export';

  const startTime =
    typeof performance !== 'undefined' && typeof performance.now === 'function'
      ? performance.now()
      : Date.now();

  const namingState = {
    prefix: safeModelName.replace(/\s+/g, '_'),
    unnamedMeshCount: 0,
  };
  const clonedRoot = cloneSubtreeForExport(rootGroup, true, namingState);
  if (!clonedRoot) {
    throw new Error('OBJ export failed: nothing exportable in rootGroup.');
  }

  if (resetRootTransform) {
    clonedRoot.position.set(0, 0, 0);
    clonedRoot.rotation.set(0, 0, 0);
    clonedRoot.quaternion.identity();
    clonedRoot.scale.set(1, 1, 1);
  }

  const transformWrapper = new THREE.Group();
  transformWrapper.scale.setScalar(scale);
  transformWrapper.add(clonedRoot);

  const targetGroup = new THREE.Group();
  targetGroup.add(transformWrapper);
  targetGroup.updateMatrixWorld(true);

  if (centerAtOrigin) {
    const bounds = new THREE.Box3().setFromObject(transformWrapper);
    if (!bounds.isEmpty()) {
      const center = bounds.getCenter(new THREE.Vector3());
      if (
        Number.isFinite(center.x) &&
        Number.isFinite(center.y) &&
        Number.isFinite(center.z)
      ) {
        transformWrapper.position.sub(center);
        targetGroup.updateMatrixWorld(true);
      }
    }
  }

  const inspectStats = inspectExportGroup(clonedRoot);
  if (inspectStats.meshCount === 0) {
    throw new Error('OBJ export failed: target group contains no exportable meshes.');
  }
  if (inspectStats.hasNaN) {
    throw new Error('OBJ export failed: geometry contains NaN or non-finite coordinates.');
  }

  const exporter = new OBJExporter();
  const rawObjText = exporter.parse(targetGroup);

  if (!hasValidObjRecords(rawObjText)) {
    throw new Error(
      'OBJ export failed: generated OBJ output is empty or missing vertex (v) / face (f) records.'
    );
  }

  if (
    (rawObjText.includes('NaN') || rawObjText.includes('Infinity')) &&
    /(?:^|\r?\n)v(?:n|t)?\s+[^\n]*(?:NaN|Infinity)/.test(rawObjText)
  ) {
    throw new Error('OBJ export failed: serialized OBJ output contains NaN or Infinity values.');
  }

  const headerLines = [
    OBJ_EXPORT_HEADER,
    `# Model: ${safeModelName}`,
    `# Objects: ${inspectStats.objectCount} | Meshes: ${inspectStats.meshCount} | Vertices: ${inspectStats.vertexCount} | Triangles: ${inspectStats.triangleCount}`,
    `# Options: scale=${scale}, centerAtOrigin=${Boolean(centerAtOrigin)}, resetRootTransform=${Boolean(resetRootTransform)}`,
  ];

  const normalizedBody = rawObjText.startsWith('#') ? rawObjText : rawObjText.replace(/^\r?\n+/, '');
  const objText = `${headerLines.join('\n')}\n${normalizedBody}`;

  const byteSize = new TextEncoder().encode(objText).length;
  const endTime =
    typeof performance !== 'undefined' && typeof performance.now === 'function'
      ? performance.now()
      : Date.now();
  const durationMs = Math.max(0, Number((endTime - startTime).toFixed(2)));

  return {
    objText,
    stats: {
      ...inspectStats,
      byteSize,
      durationMs,
      modelName: safeModelName,
    },
  };
}

/**
 * Generates an OBJ file from `rootGroup` and triggers a browser file download.
 * @param {THREE.Object3D} rootGroup
 * @param {string} [filename='model.obj']
 * @param {Object} [options]
 * @returns {{
 *   filename: string,
 *   objLength: number,
 *   byteSize: number,
 *   stats: Object
 * }}
 */
export function downloadObjFile(rootGroup, filename = 'model.obj', options = {}) {
  if (typeof document === 'undefined' || !document.body) {
    throw new Error('downloadObjFile requires a browser DOM environment with document.body.');
  }

  const rawName = String(filename || 'model.obj').trim() || 'model.obj';
  const finalFilename = /\.obj$/i.test(rawName) ? rawName : `${rawName}.obj`;
  const defaultModelName = finalFilename.replace(/\.obj$/i, '') || 'model';

  const { objText, stats } = generateObjText(rootGroup, {
    modelName: defaultModelName,
    ...options,
  });

  const blob = new Blob([objText], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = finalFilename;
  anchor.style.display = 'none';

  document.body.appendChild(anchor);
  try {
    anchor.click();
  } finally {
    if (anchor.parentNode) {
      anchor.parentNode.removeChild(anchor);
    }
    setTimeout(() => {
      URL.revokeObjectURL(url);
    }, 1000);
  }

  return {
    filename: finalFilename,
    objLength: objText.length,
    byteSize: stats.byteSize,
    stats,
  };
}

/**
 * Formats a byte count into human-readable B / KB / MB / GB text.
 * @param {number} bytes
 * @returns {string}
 */
export function formatBytes(bytes) {
  if (typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes <= 0) {
    return '0 B';
  }
  if (bytes < 1024) {
    return `${Math.round(bytes)} B`;
  }
  const kb = bytes / 1024;
  if (kb < 1024) {
    return `${kb.toFixed(1)} KB`;
  }
  const mb = kb / 1024;
  if (mb < 1024) {
    return `${mb.toFixed(2)} MB`;
  }
  const gb = mb / 1024;
  return `${gb.toFixed(2)} GB`;
}

/**
 * Formats an integer or numeric metric with locale thousands separators.
 * @param {number} n
 * @returns {string}
 */
export function formatNumber(n) {
  if (typeof n !== 'number' || !Number.isFinite(n)) {
    return '0';
  }
  return Math.round(n).toLocaleString('en-US');
}
