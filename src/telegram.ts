type TelegramView = {
 initData:string;
 ready:()=>void;
 expand:()=>void;
 isVersionAtLeast?:(version:string)=>boolean;
 disableVerticalSwipes?:()=>void;
 enableVerticalSwipes?:()=>void;
 BackButton?:{show:()=>void;hide:()=>void;onClick:(callback:()=>void)=>void;offClick:(callback:()=>void)=>void};
};

// The SDK object also exists in ordinary browsers and reports version 6.0.
export function bindTelegramBackButton(app:TelegramView|undefined,onClose:()=>void,dismissible=true):()=>void {
 const button=app?.BackButton;
 if(!dismissible||!app?.initData||app.isVersionAtLeast?.('6.1')!==true||!button)return ()=>{};
 button.onClick(onClose);
 button.show();
 return ()=>{button.offClick(onClose);button.hide();};
}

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
