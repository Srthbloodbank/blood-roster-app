/* ตัวเชื่อม Google Apps Script API สำหรับเว็บ GitHub Pages
   สร้าง db ที่หน้าตาเหมือน claude.use("db") แต่คุยกับ Apps Script แทน
   โหลด: อ่านผ่าน JSONP (GET)
   เขียน: POST no-cors (fire-and-forget) แล้ว re-fetch อัตโนมัติ */
(function(){
  var API="https://script.google.com/macros/s/AKfycbyvp6sZNTHTX5QxVwXlakdIiiq2Aocpde6QOtUnHRYHDYN__9nHuU5MT2TwFkOYf4yV/exec";
  var POLL=10000; // รีเฟรชทุก 10 วินาที
  var _cb=1, _state=null, _subs={cfg:[],events:[],log:[]}, _loading=null, _writeQ=[];

  function jsonp(cb){
    return new Promise(function(res,rej){
      var name="__blood_cb_"+(_cb++);
      var sc=document.createElement("script");
      var to=setTimeout(function(){cleanup();rej(new Error("timeout"))},25000);
      window[name]=function(d){clearTimeout(to);cleanup();res(d)};
      function cleanup(){sc.remove();try{delete window[name]}catch(e){window[name]=undefined}}
      sc.onerror=function(){clearTimeout(to);cleanup();console.error("[API] โหลดไม่สำเร็จ ตรวจ Who has access ว่าเป็น Anyone");rej(new Error("load"))};
      sc.src=API+(API.indexOf("?")<0?"?":"&")+"callback="+name+"&t="+Date.now();
      document.head.appendChild(sc);
    });
  }

  function post(ops){
    // POST no-cors - ไม่สามารถอ่าน response ได้แต่คำสั่งถึง server แน่
    return fetch(API,{method:"POST",mode:"no-cors",headers:{"Content-Type":"text/plain"},body:JSON.stringify({ops:ops})})
      .catch(function(){/* เงียบไว้ ให้ re-fetch ตรวจผล */});
  }

  function load(){
    if(_loading)return _loading;
    _loading=jsonp().then(function(d){
      console.log("[API] โหลดข้อมูลสำเร็จ",d&&d.cfg&&d.cfg.docs?d.cfg.docs.length+" หมอ":"ไม่มีข้อมูล");
      _loading=null;_state=d||{cfg:{},events:[],log:[]};
      fireAll();
      return _state;
    }).catch(function(e){console.error("[API] ผิดพลาด:",e.message);_loading=null;throw e});
    return _loading;
  }

  function fireAll(){
    if(!_state)return;
    _subs.cfg.forEach(function(fn){try{fn(makeCfgSnap())}catch(e){}});
    _subs.events.forEach(function(fn){try{fn(makeEvQuery())}catch(e){}});
    _subs.log.forEach(function(fn){try{fn(makeLogQuery())}catch(e){}});
  }
  function makeCfgSnap(){var c=(_state&&_state.cfg)||{};return {data:function(){return c}}}
  function makeEvQuery(){var ev=(_state&&_state.events)||[];
    return {docs:ev.map(function(e){return {id:e.id,data:function(){return e}}})}}
  function makeLogQuery(){var lg=(_state&&_state.log)||[];
    return {docs:lg.map(function(l,i){return {id:"l"+i,data:function(){return {t:l.t||l,ts:Date.now()}}}})}}

  function flush(){
    if(!_writeQ.length)return;
    var batch=_writeQ.slice();_writeQ.length=0;
    post(batch).then(function(){setTimeout(load,500)});
  }
  var _ft=null;function queueWrite(op){_writeQ.push(op);clearTimeout(_ft);_ft=setTimeout(flush,100);return Promise.resolve()}

  // สร้าง interface ที่เข้ากันได้กับ claude.use("db")
  var db={
    doc:function(path){
      var parts=path.split("/"),col=parts[0],id=parts[1];
      return {
        set:function(data){
          if(col==="cfg"){
            return queueWrite({t:"cfg",d:data});
          }else if(col==="events"){
            return queueWrite({t:"ev",id:id,d:data});
          }
          return Promise.resolve();
        },
        update:function(data){
          if(col==="events"){
            return queueWrite({t:"ev",id:id,d:data});
          }else if(col==="cfg"){
            var cur=(_state&&_state.cfg)||{};
            var merged=Object.assign({},cur,data);
            return queueWrite({t:"cfg",d:merged});
          }
          return Promise.resolve();
        },
        delete:function(){
          if(col==="events")return queueWrite({t:"del",id:id});
          return Promise.resolve();
        },
        onSnapshot:function(cb,err){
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
        add:function(d){
          if(name==="log")return queueWrite({t:"log",d:d});
          return Promise.resolve();
        }
      };
      return q;
    }
  };

  // mock window.claude ให้โค้ดเดิมเรียกได้
  window.claude=window.claude||{};
  window.claude.use=function(what){
    if(what!=="db")return Promise.resolve(null);
    return load().then(function(){
      // รีเฟรชทุก 10 วินาที
      setInterval(function(){load().catch(function(){})},POLL);
      return db;
    });
  };
})();
