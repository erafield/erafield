// Only these reviewed runtime rows can differ from beta-build-inputs-v1.
// Used by both the independent plan review and the offline package builder.
export const workshopPins=[
  {
    "path": "resources/erafield-connected-admission/trusted-runtime-stage/api/workshopLifecycleContract.mjs",
    "bytes": 20778,
    "sha256": "c302cf98b84c80702ad5153ff94f478f35175f548b1fb4347e8b0db808e20d30"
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
    "sha256": "ad0fc69fd712639ec6c833b0810fe51ad44c97c59f71708b26c4866a2c816f8e"
  },
  {
    "path": "resources/erafield-connected-admission/ordinary-workshop-evidence.json",
    "bytes": 1263,
    "sha256": "50da3567c4dc967db5217c28f6a59f0a6652bcd17e0900fe5cc438c6a6e6eba2"
  },
  {
    "path": "resources/erafield-connected-admission/admission.json",
    "bytes": 1550,
    "sha256": "fd63618b0b138a595da1d663cc8acd26d33df723a1fe244bbf7ed6f6d8433ec7"
  },
  {
    "path": "electron/erafield-connected-launch.json",
    "bytes": 159,
    "sha256": "972ee2307bd771d25897c55552bbd8ad6a46ba08bfa810de174de0e482c058ad"
  }
];
export const closureSha256="e11b3c3e2c538649633356eb186abb4702a0ccd57c6f83e773ec0860c2a98a0e";

export function workshopPlan(base){
 const pins=new Map(workshopPins.map(r=>[r.path,r]));
 const replace=r=>pins.get(r.path)??r;
 const image=base.image.map(replace);
 const setupPath="resources/erafield-connected-admission/trusted-runtime-stage/client/mfaSetupFlow.mjs";
 if(!image.some(r=>r.path===setupPath))image.push(pins.get(setupPath));
 return {...base,admissionSha256:pins.get("resources/erafield-connected-admission/admission.json").sha256,
  image,archiveInventory:base.archiveInventory.map(replace)};
}
