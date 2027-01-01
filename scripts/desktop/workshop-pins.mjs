// Only these reviewed runtime rows can differ from beta-build-inputs-v1.
// Used by both the independent plan review and the offline package builder.
export const workshopPins=[
  {
    "path": "resources/erafield-connected-admission/trusted-runtime-stage/api/workshopLifecycleContract.mjs",
    "bytes": 25277,
    "sha256": "bfb5cb2639b470ef8eb88149f1d7a53fc96f314c2e24435e8cd05a7f56531610"
  },
  {
    "path": "resources/erafield-connected-admission/trusted-runtime-stage/client/connectedContentRuntime.mjs",
    "bytes": 22400,
    "sha256": "ca2b85c35a510f9f259889c2f09d6ab824e68eedfa2d76968e73b5b39ddd38c8"
  },
  {
    "path": "resources/erafield-connected-admission/trusted-runtime-stage/client/workshopLifecycleClient.mjs",
    "bytes": 8435,
    "sha256": "f7d054820aec7e09cafa59f514617923a47500ef56c6220eb986624f5ce6ad0b"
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
    "bytes": 84177,
    "sha256": "9452156fe6959349769574ee2596780be0f373173288a7ba85b2b78e5f8d7ac6"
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
    "path": "resources/erafield-connected-admission/trusted-runtime-stage/client/connectedAuthTransport.mjs",
    "bytes": 14440,
    "sha256": "9f4428134c9d08aa3548be6f5bb1dfec6fed2cf9a26b9d2f02b3313036d8d601"
  },
  {
    "path": "resources/erafield-connected-admission/trusted-runtime-stage/client/desktopOAuthRuntime.mjs",
    "bytes": 10104,
    "sha256": "f515bfd6ff1f9e02fdcb4c043f3f7b023858b638de9a179363b73970b8cd9d63"
  },
  {
    "path": "resources/erafield-connected-admission/trusted-runtime-stage/client/mfaSetupFlow.mjs",
    "bytes": 10966,
    "sha256": "952321f4bf5a71cd9033b1f016ae6a8c313c7889adbe319b350e62a48d2eb0f7"
  },
  {
    "path": "resources/erafield-connected-admission/trusted-stage-receipt.json",
    "bytes": 183078,
    "sha256": "a620754cc47402ad1c5c695308c052b3737c9885aae0db8e08c42c3435896931"
  },
  {
    "path": "resources/erafield-connected-admission/ordinary-workshop-evidence.json",
    "bytes": 1263,
    "sha256": "51f8b76d1b6850bb60b73c81281c34c71d64d077f6bbd4cee115af953a3ce8f9"
  },
  {
    "path": "resources/erafield-connected-admission/admission.json",
    "bytes": 1550,
    "sha256": "04ea60bba1f75d37d1c556df82fa7aa65018c0a5dc5c3410d60e503669e90e77"
  },
  {
    "path": "electron/erafield-connected-launch.json",
    "bytes": 159,
    "sha256": "66a4c6201a8f8a22a6132c3cd4c0c5b1dc843a4ea284bb2c818f567bdd590810"
  }
];
export const closureSha256="91fc538af1103a821c8486db66f8cecd57f6cefa11e55f9d935cbef119ec0f94";

export function workshopPlan(base){
 const pins=new Map(workshopPins.map(r=>[r.path,r]));
 const replace=r=>pins.get(r.path)??r;
 const image=base.image.map(replace);
 const setupPath="resources/erafield-connected-admission/trusted-runtime-stage/client/mfaSetupFlow.mjs";
 if(!image.some(r=>r.path===setupPath))image.push(pins.get(setupPath));
 return {...base,admissionSha256:pins.get("resources/erafield-connected-admission/admission.json").sha256,
  image,archiveInventory:base.archiveInventory.map(replace)};
}
