// Geometric chevrons, independent of text font metrics.
export default function DisclosureChevron({direction="down",size=14,className,style}={}){
 const angle=direction==="up"?180:direction==="right"?-90:0;
 return <svg aria-hidden="true" focusable="false" className={className} width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" style={{display:"inline-block",verticalAlign:"middle",flexShrink:0,...style}}><path d="M4 6l4 4 4-4" transform={angle?"rotate("+angle+" 8 8)":undefined}/></svg>;
}
