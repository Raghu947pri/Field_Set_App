// Engineering export formats for indexed triangle meshes.
//   mesh = { positions: Float32/64Array (xyz), indices: Uint32Array, tri patch ids
//            (patch: Int32Array per triangle, optional), patchNames: [] }
// All coordinates in metres, aircraft geometry axes (x aft, y starboard, z up,
// origin at the nose tip).

const enc = new TextEncoder();
const f6 = (v) => (Math.abs(v) < 5e-13 ? '0' : v.toPrecision(9).replace(/\.?0+(e|$)/, '$1'));

function triNormal(P, a, b, c) {
  const ux = P[3 * b] - P[3 * a], uy = P[3 * b + 1] - P[3 * a + 1], uz = P[3 * b + 2] - P[3 * a + 2];
  const vx = P[3 * c] - P[3 * a], vy = P[3 * c + 1] - P[3 * a + 1], vz = P[3 * c + 2] - P[3 * a + 2];
  const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
  const l = Math.hypot(nx, ny, nz) || 1;
  return [nx / l, ny / l, nz / l];
}

export function stlBinary(mesh, header = 'su57-aero-lab OML (metres, x aft, y starboard, z up)') {
  const P = mesh.positions;
  const I = mesh.indices;
  const n = I.length / 3;
  const buf = new ArrayBuffer(84 + 50 * n);
  const dv = new DataView(buf);
  const h = enc.encode(header.slice(0, 79));
  new Uint8Array(buf, 0, 80).set(h);
  dv.setUint32(80, n, true);
  let o = 84;
  for (let t = 0; t < n; t++) {
    const a = I[3 * t], b = I[3 * t + 1], c = I[3 * t + 2];
    const nr = triNormal(P, a, b, c);
    for (const v of nr) {
      dv.setFloat32(o, v, true);
      o += 4;
    }
    for (const k of [a, b, c]) {
      dv.setFloat32(o, P[3 * k], true);
      dv.setFloat32(o + 4, P[3 * k + 1], true);
      dv.setFloat32(o + 8, P[3 * k + 2], true);
      o += 12;
    }
    dv.setUint16(o, 0, true);
    o += 2;
  }
  return buf;
}

// ASCII STL with one solid per patch (OpenFOAM / snappyHexMesh region names).
export function stlAsciiPatches(mesh) {
  const P = mesh.positions;
  const I = mesh.indices;
  const n = I.length / 3;
  const names = mesh.patchNames || ['aircraft'];
  const patch = mesh.patch || new Int32Array(n);
  const out = [];
  for (let p = 0; p < names.length; p++) {
    const lines = [];
    for (let t = 0; t < n; t++) {
      if (patch[t] !== p) continue;
      const a = I[3 * t], b = I[3 * t + 1], c = I[3 * t + 2];
      const nr = triNormal(P, a, b, c);
      lines.push(`  facet normal ${f6(nr[0])} ${f6(nr[1])} ${f6(nr[2])}\n    outer loop\n` +
        [a, b, c].map((k) => `      vertex ${f6(P[3 * k])} ${f6(P[3 * k + 1])} ${f6(P[3 * k + 2])}`).join('\n') +
        '\n    endloop\n  endfacet');
    }
    if (!lines.length) continue;
    out.push(`solid ${names[p]}\n${lines.join('\n')}\nendsolid ${names[p]}`);
  }
  return out.join('\n') + '\n';
}

export function objText(mesh, opts = {}) {
  const P = mesh.positions;
  const I = mesh.indices;
  const n = I.length / 3;
  const names = mesh.patchNames || ['aircraft'];
  const patch = mesh.patch || new Int32Array(n);
  const parts = [`# ${opts.title || 'su57-aero-lab outer mould line'}\n# units: metres; axes: x aft, y starboard, z up; origin at nose tip\n# ${n} triangles, ${P.length / 3} vertices\n`];
  const vl = [];
  for (let i = 0; i < P.length; i += 3) vl.push(`v ${f6(P[i])} ${f6(P[i + 1])} ${f6(P[i + 2])}`);
  parts.push(vl.join('\n'), '\n');
  for (let p = 0; p < names.length; p++) {
    const fl = [];
    for (let t = 0; t < n; t++) if (patch[t] === p) fl.push(`f ${I[3 * t] + 1} ${I[3 * t + 1] + 1} ${I[3 * t + 2] + 1}`);
    if (fl.length) parts.push(`g ${names[p]}\n`, fl.join('\n'), '\n');
  }
  return parts.join('');
}

// fields: { name: Float32Array per vertex }
export function plyText(mesh, fields = {}) {
  const P = mesh.positions;
  const I = mesh.indices;
  const nv = P.length / 3;
  const nt = I.length / 3;
  const keys = Object.keys(fields);
  const head = ['ply', 'format ascii 1.0', 'comment su57-aero-lab (metres; x aft, y starboard, z up)', `element vertex ${nv}`, 'property float x', 'property float y', 'property float z', ...keys.map((k) => `property float ${k}`), `element face ${nt}`, 'property list uchar int vertex_indices', 'end_header'];
  const lines = [];
  for (let i = 0; i < nv; i++) lines.push([P[3 * i], P[3 * i + 1], P[3 * i + 2], ...keys.map((k) => fields[k][i])].map(f6).join(' '));
  for (let t = 0; t < nt; t++) lines.push(`3 ${I[3 * t]} ${I[3 * t + 1]} ${I[3 * t + 2]}`);
  return head.join('\n') + '\n' + lines.join('\n') + '\n';
}

// Legacy VTK POLYDATA with point fields and the patch id as cell data.
export function vtkText(mesh, fields = {}, title = 'su57-aero-lab surface') {
  const P = mesh.positions;
  const I = mesh.indices;
  const nv = P.length / 3;
  const nt = I.length / 3;
  const out = ['# vtk DataFile Version 3.0', title.slice(0, 250), 'ASCII', 'DATASET POLYDATA', `POINTS ${nv} float`];
  const pl = [];
  for (let i = 0; i < nv; i++) pl.push(`${f6(P[3 * i])} ${f6(P[3 * i + 1])} ${f6(P[3 * i + 2])}`);
  out.push(pl.join('\n'), `POLYGONS ${nt} ${4 * nt}`);
  const tl = [];
  for (let t = 0; t < nt; t++) tl.push(`3 ${I[3 * t]} ${I[3 * t + 1]} ${I[3 * t + 2]}`);
  out.push(tl.join('\n'));
  if (mesh.patch) {
    out.push(`CELL_DATA ${nt}`, 'SCALARS patch_id int 1', 'LOOKUP_TABLE default');
    out.push(Array.from(mesh.patch).join('\n'));
  }
  const keys = Object.keys(fields);
  if (keys.length) {
    out.push(`POINT_DATA ${nv}`);
    for (const k of keys) {
      out.push(`SCALARS ${k} float 1`, 'LOOKUP_TABLE default');
      out.push(Array.from(fields[k], f6).join('\n'));
    }
  }
  return out.join('\n') + '\n';
}

/**
 * ISO 10303-21 (AP214, automotive_design schema) faceted B-rep: every
 * triangle is a planar FACE_SURFACE bounded by a POLY_LOOP. One FACETED_BREP
 * per closed body. This is a tessellated solid, not NURBS surfaces.
 */
export function stepFacetedBrep(bodies, opts = {}) {
  const name = opts.name || 'su57_oml';
  const L = [];
  let id = 0;
  const E = (s) => {
    id++;
    L.push(`#${id}=${s};`);
    return id;
  };
  const r = (v) => {
    const s = v.toPrecision(10);
    return s.includes('.') || s.includes('e') ? s.replace('e', 'E') : s + '.';
  };
  const ctx = E("APPLICATION_CONTEXT('automotive design')");
  E(`APPLICATION_PROTOCOL_DEFINITION('international standard','automotive_design',2000,#${ctx})`);
  const pctx = E(`PRODUCT_CONTEXT('',#${ctx},'mechanical')`);
  const prod = E(`PRODUCT('${name}','${name}','Su-57 configuration reconstruction - public-data estimate',(#${pctx}))`);
  E(`PRODUCT_RELATED_PRODUCT_CATEGORY('part',$,(#${prod}))`);
  const pdf = E(`PRODUCT_DEFINITION_FORMATION('','',#${prod})`);
  const pdc = E(`PRODUCT_DEFINITION_CONTEXT('part definition',#${ctx},'design')`);
  const pd = E(`PRODUCT_DEFINITION('design','',#${pdf},#${pdc})`);
  const pds = E(`PRODUCT_DEFINITION_SHAPE('','',#${pd})`);
  const lu = E('(LENGTH_UNIT()NAMED_UNIT(*)SI_UNIT($,.METRE.))');
  const au = E('(NAMED_UNIT(*)PLANE_ANGLE_UNIT()SI_UNIT($,.RADIAN.))');
  const su = E('(NAMED_UNIT(*)SI_UNIT($,.STERADIAN.)SOLID_ANGLE_UNIT())');
  const unc = E(`UNCERTAINTY_MEASURE_WITH_UNIT(LENGTH_MEASURE(1.E-06),#${lu},'distance_accuracy_value','confusion accuracy')`);
  const gctx = E(`(GEOMETRIC_REPRESENTATION_CONTEXT(3)GLOBAL_UNCERTAINTY_ASSIGNED_CONTEXT((#${unc}))GLOBAL_UNIT_ASSIGNED_CONTEXT((#${lu},#${au},#${su}))REPRESENTATION_CONTEXT('Context #1','3D Context with UNIT and UNCERTAINTY'))`);
  const o = E("CARTESIAN_POINT('',(0.,0.,0.))");
  const dz = E("DIRECTION('',(0.,0.,1.))");
  const dx = E("DIRECTION('',(1.,0.,0.))");
  const ax0 = E(`AXIS2_PLACEMENT_3D('',#${o},#${dz},#${dx})`);
  const breps = [];
  for (const body of bodies) {
    const P = body.positions;
    const I = body.indices;
    const pid = new Int32Array(P.length / 3);
    for (let i = 0; i < P.length / 3; i++) pid[i] = E(`CARTESIAN_POINT('',(${r(P[3 * i])},${r(P[3 * i + 1])},${r(P[3 * i + 2])}))`);
    const faces = [];
    for (let t = 0; t < I.length / 3; t++) {
      const a = I[3 * t], b = I[3 * t + 1], c = I[3 * t + 2];
      const n = triNormal(P, a, b, c);
      // reference direction: first edge
      let ex = P[3 * b] - P[3 * a], ey = P[3 * b + 1] - P[3 * a + 1], ez = P[3 * b + 2] - P[3 * a + 2];
      const el = Math.hypot(ex, ey, ez);
      if (!(el > 0) || !(Math.hypot(...n) > 0.5)) continue;
      ex /= el;
      ey /= el;
      ez /= el;
      const dn = E(`DIRECTION('',(${r(n[0])},${r(n[1])},${r(n[2])}))`);
      const dr = E(`DIRECTION('',(${r(ex)},${r(ey)},${r(ez)}))`);
      const ax = E(`AXIS2_PLACEMENT_3D('',#${pid[a]},#${dn},#${dr})`);
      const pl = E(`PLANE('',#${ax})`);
      const loop = E(`POLY_LOOP('',(#${pid[a]},#${pid[b]},#${pid[c]}))`);
      const fob = E(`FACE_OUTER_BOUND('',#${loop},.T.)`);
      faces.push(E(`FACE_SURFACE('',(#${fob}),#${pl},.T.)`));
    }
    const chunks = [];
    for (let i = 0; i < faces.length; i += 12) chunks.push(faces.slice(i, i + 12).map((f) => '#' + f).join(','));
    const shell = E(`CLOSED_SHELL('${body.name || ''}',(${chunks.join(',\n')}))`);
    breps.push(E(`FACETED_BREP('${body.name || name}',#${shell})`));
  }
  const rep = E(`FACETED_BREP_SHAPE_REPRESENTATION('${name}',(${breps.map((b) => '#' + b).join(',')},#${ax0}),#${gctx})`);
  E(`SHAPE_DEFINITION_REPRESENTATION(#${pds},#${rep})`);
  const date = opts.date || '2026-01-01T00:00:00';
  const head = [
    'ISO-10303-21;',
    'HEADER;',
    "FILE_DESCRIPTION(('Su-57 aero lab: faceted outer mould line (public-data reconstruction; estimate)'),'2;1');",
    `FILE_NAME('${name}.step','${date}',('su57-aero-lab'),(''),'su57-aero-lab exporter','su57-aero-lab','');`,
    "FILE_SCHEMA(('AUTOMOTIVE_DESIGN { 1 0 10303 214 1 1 1 1 }'));",
    'ENDSEC;',
    'DATA;',
  ];
  return head.join('\n') + '\n' + L.join('\n') + '\nENDSEC;\nEND-ISO-10303-21;\n';
}

// Gmsh script: external-flow volume around the STL (classify + reparametrise).
export function gmshGeo(opts) {
  const { stl = 'su57_oml.stl', box, h = { body: 0.08, far: 12 } } = opts;
  const [x0, x1, y0, y1, z0, z1] = box;
  return `// su57-aero-lab: Gmsh external-flow domain (template - check sizes before use)
// Geometry: ${stl} (metres; x aft, y starboard, z up). Full span (no symmetry plane).
SetFactory("Built-in");
Merge "${stl}";
// The exported triangulation (watertight, genus 0) is used as the surface mesh.
// To re-mesh the surface instead, uncomment the next two lines; the classification
// angle may need tuning, and it can fail on slivers along intersection curves.
// ClassifySurfaces{40 * Pi/180, 1, 1, Pi};
// CreateGeometry;
aircraft() = Surface{:};
Surface Loop(1) = {aircraft()};
// far-field box
lc = ${h.far};
Point(1001) = {${x0}, ${y0}, ${z0}, lc}; Point(1002) = {${x1}, ${y0}, ${z0}, lc};
Point(1003) = {${x1}, ${y1}, ${z0}, lc}; Point(1004) = {${x0}, ${y1}, ${z0}, lc};
Point(1005) = {${x0}, ${y0}, ${z1}, lc}; Point(1006) = {${x1}, ${y0}, ${z1}, lc};
Point(1007) = {${x1}, ${y1}, ${z1}, lc}; Point(1008) = {${x0}, ${y1}, ${z1}, lc};
Line(1001) = {1001,1002}; Line(1002) = {1002,1003}; Line(1003) = {1003,1004}; Line(1004) = {1004,1001};
Line(1005) = {1005,1006}; Line(1006) = {1006,1007}; Line(1007) = {1007,1008}; Line(1008) = {1008,1005};
Line(1009) = {1001,1005}; Line(1010) = {1002,1006}; Line(1011) = {1003,1007}; Line(1012) = {1004,1008};
Curve Loop(2001) = {1001,1002,1003,1004}; Plane Surface(2001) = {2001};
Curve Loop(2002) = {1005,1006,1007,1008}; Plane Surface(2002) = {2002};
Curve Loop(2003) = {1001,1010,-1005,-1009}; Plane Surface(2003) = {2003};
Curve Loop(2004) = {1002,1011,-1006,-1010}; Plane Surface(2004) = {2004};
Curve Loop(2005) = {1003,1012,-1007,-1011}; Plane Surface(2005) = {2005};
Curve Loop(2006) = {1004,1009,-1008,-1012}; Plane Surface(2006) = {2006};
Surface Loop(2) = {2001,2002,2003,2004,2005,2006};
Volume(1) = {2, 1};
Physical Surface("aircraft") = {aircraft()};
Physical Surface("farfield") = {2001,2002,2003,2004,2005,2006};
Physical Volume("fluid") = {1};
// size field: fine near the aircraft, growing to the far field
Field[1] = Distance; Field[1].SurfacesList = {aircraft()}; Field[1].Sampling = 60;
Field[2] = Threshold; Field[2].InField = 1; Field[2].SizeMin = ${h.body}; Field[2].SizeMax = lc;
Field[2].DistMin = 0.3; Field[2].DistMax = 40;
Background Field = 2;
Mesh.MeshSizeExtendFromBoundary = 0;
// Delaunay 3D, followed by Netgen optimisation, which removes most near-flat tetrahedra next to
// the surface slivers. With HXT (Algorithm3D = 10) Gmsh 4.15 skipped the Netgen pass in testing;
// to use HXT, add  Mesh 3; OptimizeMesh "Netgen";  and run  gmsh su57_clean.geo -
Mesh.Algorithm = 6; Mesh.Algorithm3D = 1;
Mesh.OptimizeNetgen = 1;
`;
}

// OpenFOAM snappyHexMesh case skeleton (text files keyed by path).
export function openFoamCase(opts) {
  const { stl = 'su57.stl', regions = ['aircraft_wall'], fs, alpha = 0, beta = 0, Lref = 7.04, Sref = 78.8, xref = [9.98, 0, 0], levels = [5, 6] } = opts;
  const a = (alpha * Math.PI) / 180;
  const b = (beta * Math.PI) / 180;
  const V = fs ? fs.V : 200;
  const U = [V * Math.cos(a) * Math.cos(b), -V * Math.sin(b), V * Math.sin(a) * Math.cos(b)];
  const hdr = (cls, obj, loc = 'system') => `FoamFile\n{\n    version     2.0;\n    format      ascii;\n    class       ${cls};\n    location    "${loc}";\n    object      ${obj};\n}\n`;
  const files = {};
  files['system/blockMeshDict'] = `${hdr('dictionary', 'blockMeshDict')}
// su57-aero-lab template: background mesh for snappyHexMesh (metres)
scale 1;
vertices
(
    (-40 -40 -30) (80 -40 -30) (80 40 -30) (-40 40 -30)
    (-40 -40 30) (80 -40 30) (80 40 30) (-40 40 30)
);
blocks ( hex (0 1 2 3 4 5 6 7) (60 40 30) simpleGrading (1 1 1) );
boundary
(
    farfield { type patch; faces ( (0 4 7 3) (1 2 6 5) (0 1 5 4) (3 7 6 2) (0 3 2 1) (4 5 6 7) ); }
);
`;
  // minimal run-control files so blockMesh / snappyHexMesh run as delivered
  files['system/controlDict'] = `${hdr('dictionary', 'controlDict')}
// su57-aero-lab: meshing only. Replace with your solver's controlDict and add
// #include "forceCoeffs" inside functions { } for force coefficients.
application     snappyHexMesh;
startFrom       startTime;
startTime       0;
stopAt          endTime;
endTime         1;
deltaT          1;
writeControl    timeStep;
writeInterval   1;
purgeWrite      0;
writeFormat     binary;
writePrecision  8;
writeCompression off;
timeFormat      general;
timePrecision   6;
runTimeModifiable true;
`;
  files['system/fvSchemes'] = `${hdr('dictionary', 'fvSchemes')}
// meshing placeholders: replace with your solver's schemes
ddtSchemes { default steadyState; }
gradSchemes { default Gauss linear; }
divSchemes { default none; }
laplacianSchemes { default Gauss linear corrected; }
interpolationSchemes { default linear; }
snGradSchemes { default corrected; }
`;
  files['system/fvSolution'] = `${hdr('dictionary', 'fvSolution')}
// meshing placeholders: replace with your solver's settings
solvers {}
`;
  files['system/decomposeParDict'] = `${hdr('dictionary', 'decomposeParDict')}
// parallel meshing: decomposePar, then mpirun -np 4 snappyHexMesh -parallel -overwrite,
// then reconstructParMesh -constant. hierarchical needs no extra library; use scotch
// where your build has it (better balance).
numberOfSubdomains 4;
method          hierarchical;
hierarchicalCoeffs
{
    n           (2 2 1);
    delta       0.001;
    order       xyz;
}
`;
  files['system/surfaceFeatureExtractDict'] = `${hdr('dictionary', 'surfaceFeatureExtractDict')}
${stl}
{
    extractionMethod extractFromSurface;
    includedAngle 150;
    subsetFeatures { nonManifoldEdges no; openEdges yes; }
    writeObj yes;
}
`;
  const regionLines = regions.map((r) => `                ${r} { level (${levels[1]} ${levels[1]}); patchInfo { type ${/face|exit/.test(r) ? 'patch' : 'wall'}; } }`).join('\n');
  files['system/snappyHexMeshDict'] = `${hdr('dictionary', 'snappyHexMeshDict')}
// su57-aero-lab template. Check refinement levels / layers for your y+ target.
castellatedMesh true;
snap            true;
addLayers       true;
geometry
{
    ${stl}
    {
        type triSurfaceMesh;
        name aircraft;
        regions
        {
${regions.map((r) => `            ${r} { name ${r}; }`).join('\n')}
        }
    }
    wake
    {
        type searchableBox;
        min (14 -9 -3);
        max (45 9 4);
    }
}
castellatedMeshControls
{
    maxLocalCells 4000000;
    maxGlobalCells 40000000;
    minRefinementCells 10;
    nCellsBetweenLevels 3;
    features ( { file "${stl.replace(/\.stl$/, '.eMesh')}"; level ${levels[1]}; } );
    refinementSurfaces
    {
        aircraft
        {
            level (${levels[0]} ${levels[1]});
            regions
            {
${regionLines}
            }
        }
    }
    resolveFeatureAngle 25;
    refinementRegions { wake { mode inside; levels ((1e15 3)); } }
    locationInMesh (-20 0.123 10.0456);
    allowFreeStandingZoneFaces true;
}
snapControls { nSmoothPatch 3; tolerance 2.0; nSolveIter 50; nRelaxIter 5; nFeatureSnapIter 10; }
addLayersControls
{
    relativeSizes true;
    layers { "aircraft.*" { nSurfaceLayers 5; } }
    expansionRatio 1.2;
    finalLayerThickness 0.3;
    minThickness 0.05;
    nGrow 0;
    featureAngle 130;
    nRelaxIter 3; nSmoothSurfaceNormals 1; nSmoothNormals 3; nSmoothThickness 10;
    maxFaceThicknessRatio 0.5; maxThicknessToMedialRatio 0.3; minMedialAxisAngle 90;
    nBufferCellsNoExtrude 0; nLayerIter 50;
}
meshQualityControls
{
    #includeEtc "caseDicts/meshQualityDict"
    nSmoothScale    4;
    errorReduction  0.75;
}
mergeTolerance 1e-6;
`;
  files['system/forceCoeffs'] = `// su57-aero-lab: force coefficient function object (include in controlDict functions)
forceCoeffs
{
    type            forceCoeffs;
    libs            (forces);
    writeControl    timeStep;
    writeInterval   1;
    patches         ( ${regions.filter((r) => !/face|exit/.test(r)).join(' ')} );
    rho             rhoInf;
    rhoInf          ${fs ? fs.rho.toPrecision(5) : 1.225};
    CofR            (${xref.join(' ')});
    liftDir         (${(-Math.sin(a)).toFixed(6)} 0 ${Math.cos(a).toFixed(6)});
    dragDir         (${(Math.cos(a) * Math.cos(b)).toFixed(6)} ${(-Math.sin(b)).toFixed(6)} ${(Math.sin(a) * Math.cos(b)).toFixed(6)});
    pitchAxis       (0 1 0);
    magUInf         ${V.toPrecision(6)};
    lRef            ${Lref.toPrecision(5)};
    Aref            ${Sref};
}
`;
  files['0/include/freestream'] = `// su57-aero-lab freestream for the selected flight condition (ISA)
// alpha ${alpha} deg, beta ${beta} deg${fs ? `, Mach ${fs.mach.toFixed(3)}, altitude-based ISA: T ${fs.T.toFixed(2)} K, p ${fs.p.toFixed(1)} Pa, rho ${fs.rho.toPrecision(5)} kg/m3` : ''}
// geometry axes: x aft, y starboard, z up  ->  freestream along +x
Uinf            (${U.map((v) => v.toPrecision(6)).join(' ')});
pInf            ${fs ? fs.p.toPrecision(6) : 101325};
TInf            ${fs ? fs.T.toPrecision(6) : 288.15};
rhoInf          ${fs ? fs.rho.toPrecision(6) : 1.225};
`;
  files['README.txt'] = `su57-aero-lab - OpenFOAM meshing template
==========================================
Contents: constant/triSurface/${stl} (named regions: ${regions.join(', ')}),
system/blockMeshDict, surfaceFeatureExtractDict, snappyHexMeshDict, forceCoeffs,
decomposeParDict (4 subdomains), meshing-only controlDict, fvSchemes and
fvSolution, and 0/include/freestream
(from the selected flight condition).

Background box: x -40..80 m, y -40..40 m, z -30..30 m (about 2 lengths ahead,
3 behind, 2 to the sides and 1.5 above and below). Enlarge it to 10-20 lengths
for production runs.

Steps (OpenFOAM v2306+ / org 11 syntax may need small edits):
  blockMesh
  surfaceFeatureExtract
  snappyHexMesh -overwrite
  checkMesh
Then set up your solver (e.g. rhoCentralFoam / rhoSimpleFoam), boundary conditions
and turbulence model. Reference values: Sref ${Sref} m2, cref ${Lref.toFixed(3)} m,
moment reference (${xref.join(', ')}) m.

IMPORTANT: the geometry is a reconstruction from public dimensions and photographs,
not manufacturer data. Results from this geometry are not Su-57 performance data.
`;
  return files;
}

export function csv(rows, header) {
  const esc = (v) => (typeof v === 'number' ? (Number.isFinite(v) ? String(+v.toPrecision(8)) : '') : `"${String(v).replace(/"/g, '""')}"`);
  return [header.join(','), ...rows.map((r) => r.map(esc).join(','))].join('\n') + '\n';
}

export function toBytes(data) {
  if (typeof data === 'string') return enc.encode(data);
  if (data instanceof ArrayBuffer) return new Uint8Array(data);
  return data;
}
