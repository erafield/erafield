// Only these reviewed runtime rows can differ from beta-build-inputs-v1.
// Used by both the independent plan review and the offline package builder.
export const workshopPins=[
  {
    "path": "resources/erafield-connected-admission/trusted-runtime-stage/api/workshopLifecycleContract.mjs",
    "bytes": 19173,
    "sha256": "56546e60ecbc8d7d56d04a37f6cc7d0624cd198c90ea1983865a2887eff3d288"
  },
  {
    "path": "resources/erafield-connected-admission/trusted-runtime-stage/client/connectedContentRuntime.mjs",
    "bytes": 21540,
    "sha256": "2643f276306be14abdaf0b601a6e5773d9f87205faf1e232146c9bf3bb60cb6b"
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
    "bytes": 77089,
    "sha256": "088044f7015c3fa5ce46887405da5b90625453adba54895db8c89affcb726c80"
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
    "sha256": "8dd3cd6d35c7302b3bb6d0bad280544e0e5fcb7651d31ebc1aaee0c10c218b99"
  },
  {
    "path": "resources/erafield-connected-admission/ordinary-workshop-evidence.json",
    "bytes": 1236,
    "sha256": "ad329df07195cd9431e3c871ef874cdb91013ee494fe19159e99d856887afb19"
  },
  {
    "path": "resources/erafield-connected-admission/admission.json",
    "bytes": 1550,
    "sha256": "80bac51292225a02d144fdeea165bba711d5ee3dddae435f85563e91ca04b6a5"
  },
  {
    "path": "electron/erafield-connected-launch.json",
    "bytes": 159,
    "sha256": "2416571e61ad5e88830ca5be82960b32b23e80650ee42bd5954b944e66b1ee2f"
  }
];
export const closureSha256="c3c49966b3947c7e34d4fcbbccbe290cc968abbc3e57a86415c73a27d52ac22a";

export function workshopPlan(base){
 const pins=new Map(workshopPins.map(r=>[r.path,r]));
 const replace=r=>pins.get(r.path)??r;
 return {...base,admissionSha256:pins.get("resources/erafield-connected-admission/admission.json").sha256,
  image:base.image.map(replace),archiveInventory:base.archiveInventory.map(replace)};
}
