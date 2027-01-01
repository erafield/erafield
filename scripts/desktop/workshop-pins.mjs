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
    "bytes": 22129,
    "sha256": "aca57f4293bd49a1d8f62935d307bf5085f1acdb4f497660cc85ae6c812ea038"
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
    "bytes": 81297,
    "sha256": "feb0335fc28e97244d6949f21777ca1013465e599c288635004e7ddaad4d9379"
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
    "path": "resources/erafield-connected-admission/trusted-runtime-stage/client/mfaSetupFlow.mjs",
    "bytes": 9713,
    "sha256": "e9f3ea27767d579ccd59a0e518ac2c3637cb304f977306313518dc92f30b5f48"
  },
  {
    "path": "resources/erafield-connected-admission/trusted-stage-receipt.json",
    "bytes": 183076,
    "sha256": "c44a921a9f1f6bebd6e9606c934d9eb321c9200c3725b3c8366d2c0e124997f2"
  },
  {
    "path": "resources/erafield-connected-admission/ordinary-workshop-evidence.json",
    "bytes": 1263,
    "sha256": "f1188aa660b378e3622c00d4904796158a75bba6577dcdbe6f33f6fa09b13e12"
  },
  {
    "path": "resources/erafield-connected-admission/admission.json",
    "bytes": 1550,
    "sha256": "408e6dda1140a8b76632bde63d2c2062910128c626edc191121d28738a365562"
  },
  {
    "path": "electron/erafield-connected-launch.json",
    "bytes": 159,
    "sha256": "be7dc4975a88f762cbac7df8707534a85ea697194e3477a60c6b60833330cb6a"
  }
];
export const closureSha256="8ef6323470eea2d6b677f290fb1441c825550457aa435c88aae79be9b2b43436";

export function workshopPlan(base){
 const pins=new Map(workshopPins.map(r=>[r.path,r]));
 const replace=r=>pins.get(r.path)??r;
 const image=base.image.map(replace);
 const setupPath="resources/erafield-connected-admission/trusted-runtime-stage/client/mfaSetupFlow.mjs";
 if(!image.some(r=>r.path===setupPath))image.push(pins.get(setupPath));
 return {...base,admissionSha256:pins.get("resources/erafield-connected-admission/admission.json").sha256,
  image,archiveInventory:base.archiveInventory.map(replace)};
}
