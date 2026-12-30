/* ตัวเชื่อม Google Apps Script API v2 - มีการ retry และแสดง error ชัดเจน */
(function(){
  var API="https://script.google.com/macros/s/AKfycbyvp6sZNTHTX5QxVwXlakdIiiq2Aocpde6QOtUnHRYHDYN__9nHuU5MT2TwFkOYf4yV/exec";
  var POLL=10000, RETRY_DELAYS=[0,1500,3500];
  var _cb=1, _state=null, _subs={cfg:[],events:[],log:[]}, _loading=null, _writeQ=[];

  function jsonp(){
    return new Promise(function(res,rej){
      var name="__bc_"+(_cb++)+"_"+Math.random().toString(36).slice(2,8);
      var sc=document.createElement("script");
      var done=false;
      var to=setTimeout(function(){if(done)return;done=true;cleanup();rej(new Error("หมดเวลา — เน็ตช้า หรือ Apps Script ไม่ตอบ"))},30000);
      window[name]=function(d){if(done)return;done=true;clearTimeout(to);cleanup();res(d)};
      function cleanup(){try{sc.parentNode&&sc.parentNode.removeChild(sc)}catch(e){}try{delete window[name]}catch(e){window[name]=undefined}}
      sc.onerror=function(){if(done)return;done=true;clearTimeout(to);cleanup();rej(new Error("โหลดไม่ได้ — อาจเป็น Apps Script Deploy ไม่ได้ตั้งเป็น Anyone"))};
      sc.async=true;
      sc.src=API+(API.indexOf("?")<0?"?":"&")+"callback="+name+"&_="+Date.now();
      (document.head||document.documentElement).appendChild(sc);
    });
  }

  function tryLoad(attempt){
    attempt=attempt||0;
    return jsonp().catch(function(e){
      if(attempt<RETRY_DELAYS.length-1){
        console.warn("[API] ลอง #"+(attempt+1)+" ไม่สำเร็จ:",e.message,"- รอ",RETRY_DELAYS[attempt+1],"ms แล้วลองใหม่");
        return new Promise(function(r){setTimeout(r,RETRY_DELAYS[attempt+1])}).then(function(){return tryLoad(attempt+1)});
      }
      throw e;
    });
  }

  function post(ops){
    return fetch(API,{method:"POST",mode:"no-cors",headers:{"Content-Type":"text/plain"},body:JSON.stringify({ops:ops})})
      .catch(function(e){console.warn("[API] POST ผิดพลาด (จะ re-fetch):",e.message)});
  }

  function load(){
    if(_loading)return _loading;
    _loading=tryLoad().then(function(d){
      console.log("[API] ✓ โหลดข้อมูล:",d&&d.cfg&&d.cfg.docs?(d.cfg.docs.length+" หมอ, "+(d.events||[]).length+" แผน"):"ว่าง");
      _loading=null;_state=d||{cfg:{},events:[],log:[]};
      fireAll();
      return _state;
    }).catch(function(e){_loading=null;throw e});
    return _loading;
  }

  function fireAll(){
    if(!_state)return;
    _subs.cfg.forEach(function(fn){try{fn(makeCfgSnap())}catch(e){console.error(e)}});
    _subs.events.forEach(function(fn){try{fn(makeEvQuery())}catch(e){console.error(e)}});
    _subs.log.forEach(function(fn){try{fn(makeLogQuery())}catch(e){console.error(e)}});
  }
  function makeCfgSnap(){var c=(_state&&_state.cfg)||{};return {data:function(){return c}}}
  function makeEvQuery(){var ev=(_state&&_state.events)||[];
    return {docs:ev.map(function(e){return {id:e.id,data:function(){return e}}})}}
  function makeLogQuery(){var lg=(_state&&_state.log)||[];
    return {docs:lg.map(function(l,i){return {id:"l"+i,data:function(){return {t:l.t||l,ts:Date.now()}}}})}}

  var _ft=null;
  function flush(){if(!_writeQ.length)return;var b=_writeQ.slice();_writeQ.length=0;post(b).then(function(){setTimeout(function(){load().catch(function(){})},800)})}
  function queueWrite(op){_writeQ.push(op);clearTimeout(_ft);_ft=setTimeout(flush,100);return Promise.resolve()}

  var db={
    doc:function(path){
      var parts=path.split("/"),col=parts[0],id=parts[1];
      return {
        set:function(data){
          if(col==="cfg")return queueWrite({t:"cfg",d:data});
          if(col==="events")return queueWrite({t:"ev",id:id,d:data});
          return Promise.resolve();
        },
        update:function(data){
          if(col==="events")return queueWrite({t:"ev",id:id,d:data});
          if(col==="cfg"){var cur=(_state&&_state.cfg)||{};return queueWrite({t:"cfg",d:Object.assign({},cur,data)})}
          return Promise.resolve();
        },
        delete:function(){if(col==="events")return queueWrite({t:"del",id:id});return Promise.resolve()},
        onSnapshot:function(cb){
          _subs[col==="cfg"?"cfg":"events"].push(cb);
          if(_state)setTimeout(function(){cb(col==="cfg"?makeCfgSnap():makeEvQuery())},0);
          return function(){};
        }
      };
    },
    collection:function(name){
      var q={
        orderBy:function(){return q},
        limit:function(){return q},
        onSnapshot:function(cb){
          _subs[name==="log"?"log":"events"].push(cb);
          if(_state)setTimeout(function(){cb(name==="log"?makeLogQuery():makeEvQuery())},0);
          return function(){};
        },
        add:function(d){if(name==="log")return queueWrite({t:"log",d:d});return Promise.resolve()}
      };
      return q;
    }
  };

  // แสดง error overlay ถ้าโหลดไม่สำเร็จ
  function showError(msg){
    var e=document.getElementById("__api_err");
    if(!e){e=document.createElement("div");e.id="__api_err";
      e.style.cssText="position:fixed;top:10px;left:10px;right:10px;background:#fff0f0;border:2px solid #d00;color:#a00;padding:14px 18px;border-radius:10px;font:14px/1.6 system-ui,sans-serif;z-index:9999;box-shadow:0 4px 16px rgba(0,0,0,.2)";
      document.body.appendChild(e);
    }
    e.innerHTML='<b>⚠ เชื่อมต่อข้อมูลไม่ได้</b><br>'+msg+'<br><br><button onclick="location.reload()" style="padding:6px 14px;background:#d00;color:#fff;border:0;border-radius:6px;font-weight:bold;cursor:pointer">ลองใหม่</button>';
  }

  window.claude=window.claude||{};
  window.claude.use=function(what){
    if(what!=="db")return Promise.resolve(null);
    return load().then(function(){
      var e=document.getElementById("__api_err");if(e)e.remove();
      setInterval(function(){load().catch(function(e){console.warn("[API] polling fail:",e.message)})},POLL);
      return db;
    }).catch(function(e){
      showError(e.message);
      return null;
    });
  };
})();
