// Signup-only policy shared by trusted runtime and transport; existing sign-in is unchanged.
// Supabase's documented required character groups; maximum bcrypt input in UTF-8 bytes.
const symbols="!@#$%^&*()_+-=[]{};'\\:\"|<>?,./`~";
export function validNewAccountPassword(value){
 if(typeof value!=='string'||value.includes('\0')||!value.isWellFormed()||[...value].length<8||new TextEncoder().encode(value).byteLength>72)return false;
 return /[a-z]/.test(value)&&/[A-Z]/.test(value)&&/[0-9]/.test(value)&&[...value].some(c=>symbols.includes(c));
}
