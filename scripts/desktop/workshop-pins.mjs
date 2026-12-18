// Only these reviewed runtime rows can differ from beta-build-inputs-v1.
// Used by both the independent plan review and the offline package builder.
export const workshopPins=[
  {
    "path": "resources/erafield-connected-admission/trusted-runtime-stage/api/workshopLifecycleContract.mjs",
    "bytes": 10736,
    "sha256": "417c57fc2b62032c3f1636bff8b307e49094692cb7391160881f2b9985d71f8f"
  },
  {
    "path": "resources/erafield-connected-admission/trusted-runtime-stage/client/connectedContentRuntime.mjs",
    "bytes": 20780,
    "sha256": "b2b3267e4c55c6fa40e6be2282e4593e1c6eeae1d933a074dd0f14fdac9af3e4"
  },
  {
    "path": "resources/erafield-connected-admission/trusted-runtime-stage/client/workshopLifecycleClient.mjs",
    "bytes": 7803,
    "sha256": "ca50dcdf62e1b5bceb0cf2986ad971883c0073643ce2921f86cc8886d4837507"
  },
  {
    "path": "resources/erafield-connected-admission/trusted-stage-receipt.json",
    "bytes": 182854,
    "sha256": "32e5d321dda1fc654af15325c7f84dbeb919652269adde4b4c7ddb8f120c7e9d"
  },
  {
    "path": "resources/erafield-connected-admission/ordinary-workshop-evidence.json",
    "bytes": 999,
    "sha256": "f33ebab32bb36f237ed338adc314eb07f3dc0c354696cb734f58c71b74080583"
  },
  {
    "path": "resources/erafield-connected-admission/admission.json",
    "bytes": 1581,
    "sha256": "dd1c6ee44a5e0929fec88663b2c9b055318359e0f815f939c04df43838631997"
  },
  {
    "path": "electron/erafield-connected-launch.json",
    "bytes": 159,
    "sha256": "68866eee9860745d0bf3977f1a672ed0f5d37dcca182b55923697e0aa96794ae"
  }
];
export const closureSha256="3568bebf58986d67accc261dc0e88e81813a9ec55c1e857b9e2a5f6b81b37db6";

export function workshopPlan(base){
 const pins=new Map(workshopPins.map(r=>[r.path,r]));
 const replace=r=>pins.get(r.path)??r;
 return {...base,admissionSha256:pins.get("resources/erafield-connected-admission/admission.json").sha256,
  image:base.image.map(replace),archiveInventory:base.archiveInventory.map(replace)};
}
