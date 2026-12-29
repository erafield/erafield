// Only these reviewed runtime rows can differ from beta-build-inputs-v1.
// Used by both the independent plan review and the offline package builder.
export const workshopPins=[
  {
    "path": "resources/erafield-connected-admission/trusted-runtime-stage/api/workshopLifecycleContract.mjs",
    "bytes": 18520,
    "sha256": "bca70b290683d759c162b28a894cf6e678d704b1d041206fae54e88d3987bf65"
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
    "sha256": "ea67071e919ba294252d21cd80ec0e35f770b7ee39abbafc37c483c4a8c316b8"
  },
  {
    "path": "resources/erafield-connected-admission/ordinary-workshop-evidence.json",
    "bytes": 1236,
    "sha256": "26f7c1525344d52b875b9c7bcf90d09da75d1bee04975ea3675f78dd0184b244"
  },
  {
    "path": "resources/erafield-connected-admission/admission.json",
    "bytes": 1550,
    "sha256": "35950e378229dbed4f3fa44c26c921c50cc2b6e5acf117b084f1c141075e5bf0"
  },
  {
    "path": "electron/erafield-connected-launch.json",
    "bytes": 159,
    "sha256": "a04fd2842c9c7418e371aca38a334d21f35a1230247d47e27f11b1ac28ddd973"
  }
];
export const closureSha256="03a73b45cf98c7b5f10e538b3484350872827db2ee068e3868c33b38553a1719";

export function workshopPlan(base){
 const pins=new Map(workshopPins.map(r=>[r.path,r]));
 const replace=r=>pins.get(r.path)??r;
 return {...base,admissionSha256:pins.get("resources/erafield-connected-admission/admission.json").sha256,
  image:base.image.map(replace),archiveInventory:base.archiveInventory.map(replace)};
}
