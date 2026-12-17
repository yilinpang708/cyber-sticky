window.desktopRequests = {};
window.fetch = (url, options={}) => {
 if(String(url).includes('/api/organize')) return new Promise((resolve,reject)=>{
  const token=crypto.randomUUID();
  window.desktopRequests[token]={resolve,reject};
  window.webkit.messageHandlers.desktop.postMessage({action:'organize',token,body:JSON.parse(options.body||'{}')});
 });
 return Promise.reject(new Error('不支持的网络请求'));
};
