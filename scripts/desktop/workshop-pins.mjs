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
    "bytes": 80437,
    "sha256": "38b9d182a783f64b2fea4157de8b32344f434a6ef4e299b35d5b54bb26df4a17"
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
    "sha256": "1cc504561ccbb5160a6ee99d395c5c5eb77e93893d76b94f274d63029adebda8"
  },
  {
    "path": "resources/erafield-connected-admission/ordinary-workshop-evidence.json",
    "bytes": 1263,
    "sha256": "108dfb2a843261dc15b56523836c82fd9515cfd7aeaab0740e2a10bba6522bc1"
  },
  {
    "path": "resources/erafield-connected-admission/admission.json",
    "bytes": 1550,
    "sha256": "b7280950c1e7cc571f38ff14418010ebd024def52647a8924dea33a27e60311e"
  },
  {
    "path": "electron/erafield-connected-launch.json",
    "bytes": 159,
    "sha256": "3b8ba267918b0261d057252f6044dea9242f7d5abec1aa63f9a9dbccd9580a55"
  }
];
export const closureSha256="0f6b00daa8519905d425375fb3b00c713ef6c125132646742bf7718dc805b97b";

export function workshopPlan(base){
 const pins=new Map(workshopPins.map(r=>[r.path,r]));
 const replace=r=>pins.get(r.path)??r;
 const image=base.image.map(replace);
 const setupPath="resources/erafield-connected-admission/trusted-runtime-stage/client/mfaSetupFlow.mjs";
 if(!image.some(r=>r.path===setupPath))image.push(pins.get(setupPath));
 return {...base,admissionSha256:pins.get("resources/erafield-connected-admission/admission.json").sha256,
  image,archiveInventory:base.archiveInventory.map(replace)};
}
