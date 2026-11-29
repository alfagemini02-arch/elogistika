type TelegramView = {
 initData:string;
 ready:()=>void;
 expand:()=>void;
 isVersionAtLeast?:(version:string)=>boolean;
 disableVerticalSwipes?:()=>void;
 enableVerticalSwipes?:()=>void;
};

// The SDK object also exists in ordinary browsers and reports version 6.0.
// Swipe control is supported only by Telegram Mini Apps version 7.7+.
// https://core.telegram.org/bots/webapps#initializing-mini-apps
export function initializeTelegramView(app?:TelegramView):()=>void {
 if(!app?.initData)return ()=>{};
 app.ready();
 app.expand();
 const canControlSwipes=app.isVersionAtLeast?.('7.7')===true&&!!app.disableVerticalSwipes&&!!app.enableVerticalSwipes;
 if(canControlSwipes)app.disableVerticalSwipes!();
 return ()=>{if(canControlSwipes)app.enableVerticalSwipes!();};
}
