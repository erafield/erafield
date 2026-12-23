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
    "bytes": 8438,
    "sha256": "5053caff0a0910168bc85ee4fee8603c2f7e754c71bf0ff500074b397f603527"
  },
  {
    "path": "resources/erafield-connected-admission/trusted-runtime-stage/validation/zipEnvelope.mjs",
    "bytes": 21057,
    "sha256": "d4b8b9f43640e9cd0c212eaff3adb8c0ed14493c26c97a7bcd9e8a9afa56f2df"
  },
  {
    "path": "resources/erafield-connected-admission/trusted-stage-receipt.json",
    "bytes": 182854,
    "sha256": "d5408f571abf3f6e8ae67c58da37d39b670f7b072a66f4bfc6331e7a5bb2c7b9"
  },
  {
    "path": "resources/erafield-connected-admission/ordinary-workshop-evidence.json",
    "bytes": 1171,
    "sha256": "d009cafd3b00c652298f4ecf8bf32e8e999baab6a94240add3c1dcbb9b9a1197"
  },
  {
    "path": "resources/erafield-connected-admission/admission.json",
    "bytes": 1564,
    "sha256": "1744d1acf7d2ef84987a65e875f73a2a307f6e95a0f1a1eb82889ab8d96b374b"
  },
  {
    "path": "electron/erafield-connected-launch.json",
    "bytes": 159,
    "sha256": "e69570b9caba4542fbe4938c292c10040020943ee9ae0d8d461a19dd53227c73"
  }
];
export const closureSha256="096a15ba31f10710354e506a631b33f671cb0aa228ffbbc3920c08c9c007fc0f";

export function workshopPlan(base){
 const pins=new Map(workshopPins.map(r=>[r.path,r]));
 const replace=r=>pins.get(r.path)??r;
 return {...base,admissionSha256:pins.get("resources/erafield-connected-admission/admission.json").sha256,
  image:base.image.map(replace),archiveInventory:base.archiveInventory.map(replace)};
}
