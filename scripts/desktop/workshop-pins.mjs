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
    "bytes": 21117,
    "sha256": "c7f58d8711d97d7c422dc65781d1d6fb5f204cb577d3cae4a6276f143c9ac82f"
  },
  {
    "path": "resources/erafield-connected-admission/trusted-runtime-stage/client/workshopLifecycleClient.mjs",
    "bytes": 7803,
    "sha256": "ca50dcdf62e1b5bceb0cf2986ad971883c0073643ce2921f86cc8886d4837507"
  },
  {
    "path": "resources/erafield-connected-admission/trusted-runtime-stage/api/contentReadRoutes.mjs",
    "bytes": 3571,
    "sha256": "a5663b9bba249b518385d6284f8d7a85491fb5b1785ef61da13d3c6bdbc3a5b7"
  },
  {
    "path": "resources/erafield-connected-admission/trusted-runtime-stage/api/contentWriteRoutes.mjs",
    "bytes": 1907,
    "sha256": "d105204487fa00053b56297969037aa0a5144e64029167b9cee4bc40b63401e4"
  },
  {
    "path": "resources/erafield-connected-admission/trusted-runtime-stage/client/alphaPlayerSessionRuntime.mjs",
    "bytes": 75272,
    "sha256": "02c4afec3f1fdd5d4e010ae3253110a348afd1392800227160f74662ef0e205a"
  },
  {
    "path": "resources/erafield-connected-admission/trusted-runtime-stage/client/connectedContentTransport.mjs",
    "bytes": 13050,
    "sha256": "c66a3b2c8625bc216965bf17e8a1d3268968015157966b04eaba50a1507687db"
  },
  {
    "path": "resources/erafield-connected-admission/trusted-runtime-stage/validation/cloudSaveManifest.mjs",
    "bytes": 8703,
    "sha256": "c64b3476e570594c261f2f4306b70a60a82b90d2cb87541a5c0f42a14ead3f9b"
  },
  {
    "path": "resources/erafield-connected-admission/trusted-runtime-stage/validation/zipEnvelope.mjs",
    "bytes": 21057,
    "sha256": "d4b8b9f43640e9cd0c212eaff3adb8c0ed14493c26c97a7bcd9e8a9afa56f2df"
  },
  {
    "path": "resources/erafield-connected-admission/trusted-stage-receipt.json",
    "bytes": 182854,
    "sha256": "c2541076847defe35754e22e10899dfe2c7486e69a8f276f02c3fece9a8b01f7"
  },
  {
    "path": "resources/erafield-connected-admission/ordinary-workshop-evidence.json",
    "bytes": 1171,
    "sha256": "55f81ad5a05cf5a2a33c4824c4101585328606fa52d8c63e643bc77c374af1bc"
  },
  {
    "path": "resources/erafield-connected-admission/admission.json",
    "bytes": 1564,
    "sha256": "461c7ec5573a705c1fb452825dac7bbe5070968e72d0af7d471b9e6465ff5332"
  },
  {
    "path": "electron/erafield-connected-launch.json",
    "bytes": 159,
    "sha256": "018ca0fc60e173359445081c85aa89489ba5d1eb3980e4befdf19e87a531528b"
  }
];
export const closureSha256="601f1272dc30b198be9ed7b92c75cf76e2ddae5fc64cc92c294a8d0db8c7c6f4";

export function workshopPlan(base){
 const pins=new Map(workshopPins.map(r=>[r.path,r]));
 const replace=r=>pins.get(r.path)??r;
 return {...base,admissionSha256:pins.get("resources/erafield-connected-admission/admission.json").sha256,
  image:base.image.map(replace),archiveInventory:base.archiveInventory.map(replace)};
}
