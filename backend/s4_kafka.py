"""Opt-in Kafka worker for the S4/S5 adapters; offsets advance only after durable processing."""
import json
import logging
import os
import threading
import time

from confluent_kafka import Consumer, Producer, KafkaException

LOG=logging.getLogger(__name__)
TOPICS=['ods.s4.capture.reply','ods.s4.clip']
COMMAND='ods.s4.capture.command'


class S4KafkaWorker:
    # Padrões do S4 também no nível da classe: instâncias criadas sem __init__ seguem S4.
    name,topics,command='S4',TOPICS,COMMAND

    def __init__(self,adapter,broker,*,consumer_factory=Consumer,producer_factory=Producer,
                 name='S4',topics=TOPICS,command=COMMAND,group_id=None):
        self.adapter,self.broker=adapter,broker
        self.name,self.topics,self.command=name,list(topics),command
        self.stop=threading.Event()
        self.lock=threading.Lock()
        self.detail=f'Adaptador {name} iniciando.'
        self.running=self.assigned=self.connected=False
        self.fatal=False
        group_id=group_id or os.getenv('S4_GROUP_ID','a1-s4-v1')
        self.consumer=consumer_factory({'bootstrap.servers':broker,'group.id':group_id,
            'auto.offset.reset':'earliest','enable.auto.commit':False,'enable.auto.offset.store':False,
            'allow.auto.create.topics':False,'session.timeout.ms':10000,'socket.timeout.ms':5000})
        try:
            self.producer=producer_factory({'bootstrap.servers':broker,'enable.idempotence':True,'acks':'all',
                'allow.auto.create.topics':False,'delivery.timeout.ms':5000,'socket.timeout.ms':5000})
        except BaseException:
            self.consumer.close()
            raise

    def _assign(self,consumer,partitions): self.assigned=True
    def _revoke(self,consumer,partitions): self.assigned=False

    def send(self,topic,message):
        receipt=[]
        def delivered(error,msg): receipt.append(error)
        self.producer.produce(topic,key=message['message_id'],value=json.dumps(message,allow_nan=False).encode(),on_delivery=delivered)
        remaining=self.producer.flush(5)
        if remaining or not receipt or receipt[0] is not None:
            raise RuntimeError(f'Entrega {self.name} não confirmada; pedido retido para reenvio')

    def process(self,msg):
        """A DB exception escapes: no commit and no next message bypass."""
        try:
            if msg.topic() not in self.topics: raise ValueError(f'tópico {self.name} inválido')
            message=json.loads(msg.value().decode('utf-8'))
            if message.get('schema')!=msg.topic(): raise ValueError(f'schema difere do tópico {self.name}')
        except (ValueError,UnicodeError,AttributeError,TypeError,RecursionError) as exc:
            self.adapter.reject(None,f'JSON/tópico inválido: {exc}; offset={msg.offset()}')
        else:
            self.adapter.receive(message)
        offsets=self.consumer.commit(message=msg,asynchronous=False)
        if any(getattr(p,'error',None) for p in offsets or []): raise RuntimeError(f'Commit {self.name} não confirmado')

    def run(self):
        try:
            if self.stop.is_set(): return
            self.running=True
            self.consumer.subscribe(self.topics,on_assign=self._assign,on_revoke=self._revoke,on_lost=self._revoke)
            probe_at=0
            while not self.stop.is_set():
                if time.monotonic()>=probe_at:
                    try:
                        metadata=self.consumer.list_topics(timeout=2)
                        if not metadata.brokers or any(t not in metadata.topics or metadata.topics[t].error for t in self.topics+[self.command]):
                            raise RuntimeError(f'Tópicos {self.name} indisponíveis; provisionar explicitamente')
                        self.connected=True
                    except (KafkaException,RuntimeError) as exc:
                        self.connected=False
                        self.detail=str(exc)
                    probe_at=time.monotonic()+5
                msg=self.consumer.poll(.2)
                if msg is not None:
                    if msg.error():
                        self.connected=False
                        self.detail=str(msg.error())
                        self.stop.wait(.2)
                        continue
                    if self.stop.is_set(): break
                    self.process(msg)
                if not self.connected:
                    self.adapter.expire()
                    continue
                try:
                    self.adapter.dispatch_pending(self.send,limit=1)
                except (BufferError,KafkaException,RuntimeError) as exc:
                    # An uncertain send keeps its durable ID and next retry time.
                    self.connected=False
                    self.detail=str(exc)
                else:
                    self.detail=f'Transporte {self.name} conectado; disponibilidade/correção do serviço exige prova própria.'
        except Exception as exc:
            self.fatal=True
            self.detail=f'Adaptador {self.name} parou: {type(exc).__name__}: {exc}'
            LOG.exception(self.detail)
        finally:
            self.running=False
            self.connected=False
            self.consumer.close()
            self.producer.flush(5)

    def parar(self): self.stop.set()

    def health_snapshot(self):
        return {'name':self.name.lower(),'status':'UP' if self.running and self.assigned and self.connected and not self.fatal and not self.stop.is_set() else 'DOWN',
                'detail':self.detail}


def S5KafkaWorker(adapter,broker,**factories):
    """S5 EVENT queries: A1 publishes ods.s5.metrics.query and reads the correlated reply."""
    return S4KafkaWorker(adapter,broker,name='S5',topics=['ods.s5.metrics.reply'],command='ods.s5.metrics.query',
                         group_id=os.getenv('S5_GROUP_ID','a1-s5-v1'),**factories)
