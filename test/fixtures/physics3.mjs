const minMax = (Minimum, Maximum) => ({ Minimum, Default: 0, Maximum });

export function physicsFixture(outputCount = 1) {
  return {
    Version: 3,
    Meta: {
      Fps: 60,
      EffectiveForces: { Gravity: { X: 0, Y: -1 }, Wind: { X: 0.25, Y: 0 } },
      PhysicsDictionary: [{ Id: 'PhysicsHead', Name: '<Head>' }, { Id: 'PhysicsTail', Name: 'Tail' }]
    },
    PhysicsSettings: [
      {
        Id: 'PhysicsHead',
        Input: [{ Source: { Target: 'Parameter', Id: 'ParamIn' }, Type: 'Angle', Weight: 40, Reflect: true }],
        Output: Array.from({ length: outputCount }, (_, index) => ({
          Destination: { Target: 'Parameter', Id: `ParamOut${index + 1}` },
          Type: 'Angle', Weight: 100, Reflect: false, VertexIndex: 1, Scale: 1.25
        })),
        Vertices: [
          { Position: { X: 0, Y: 0 }, Mobility: 1, Delay: 1, Acceleration: 1, Radius: 0 },
          { Position: { X: 0, Y: 10 }, Mobility: 0.85, Delay: 0.65, Acceleration: 1.1, Radius: 10 }
        ],
        Normalization: { Position: minMax(-10, 10), Angle: minMax(-30, 30) }
      },
      {
        Id: 'PhysicsTail',
        Input: [],
        Output: [{ Destination: { Id: 'ParamTailOnly' }, Weight: 0, Reflect: true }],
        Vertices: []
      }
    ]
  };
}
