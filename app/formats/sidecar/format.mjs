const suffixes = new Map([
  ['exp3.json', 'expressions'], ['exp.json', 'expressions'],
  ['pose3.json', 'poseEffects'], ['pose.json', 'poseEffects'],
  ['physics.json', 'physicsConfiguration'], ['physics', 'physicsConfiguration'],
  ['cdi3.json', 'parameterNames'], ['userdata3.json', 'meshUserData'],
  ['motionsync3.json', 'motionSync'], ['vtube.json', 'vtube']
]);

export function sidecarType(filename) {
  const name = filename.toLowerCase();
  for (const [suffix, kind] of suffixes) {
    if (name === suffix || name.endsWith('.' + suffix)) return kind;
  }
}
